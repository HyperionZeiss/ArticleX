import { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  AppError,
  asyncHandler,
  authenticate,
  buildPaginationMeta,
  createLogger,
  createServiceApp,
  errorHandler,
  notFoundHandler,
  parsePagination,
  RabbitMQClient,
  verifyAccessToken,
  type AuthenticatedRequest,
  type JwtUserPayload,
  type RabbitMessageEnvelope,
} from "@articlex/core";

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  SERVICE_PORT: z.coerce.number().default(4006),
  JWT_ACCESS_SECRET: z.string().min(16),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("notification-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const app = createServiceApp({ serviceName: "notification-service", logger });

const streamClients = new Map<string, Set<{ write: (chunk: string) => void; end: () => void }>>();

const notificationIdParamsSchema = z.object({
  notificationId: z.string().cuid(),
});

const listQuerySchema = z.object({
  unreadOnly: z
    .string()
    .optional()
    .transform((value) => value === "true"),
});

const followEventSchema = z.object({
  followerId: z.string().cuid(),
  targetUserId: z.string().cuid(),
});

const commentEventSchema = z.object({
  commentId: z.string().cuid(),
  postId: z.string().cuid(),
  authorId: z.string().cuid(),
  postAuthorId: z.string().cuid(),
  contentPreview: z.string().optional(),
});

const likeEventSchema = z.object({
  postId: z.string().cuid(),
  actorId: z.string().cuid(),
  postAuthorId: z.string().cuid(),
});

const bookmarkEventSchema = z.object({
  postId: z.string().cuid(),
  actorId: z.string().cuid(),
  postAuthorId: z.string().cuid(),
});

const publishedEventSchema = z.object({
  postId: z.string().cuid(),
  authorId: z.string().cuid(),
  slug: z.string(),
  title: z.string(),
});

app.get(
  "/notifications",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = requireViewer(req).sub;
    const pagination = parsePagination(req.query as Record<string, unknown>);
    const { unreadOnly } = listQuerySchema.parse(req.query);

    const where = {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
    };

    const [totalItems, items, unreadCount] = await prisma.$transaction([
      prisma.notification.count({ where }),
      prisma.notification.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          type: true,
          payload: true,
          readAt: true,
          createdAt: true,
          actor: {
            select: {
              id: true,
              username: true,
              avatar: true,
            },
          },
        },
      }),
      prisma.notification.count({
        where: {
          userId,
          readAt: null,
        },
      }),
    ]);

    res.json({
      items,
      unreadCount,
      pagination: buildPaginationMeta(pagination, totalItems),
    });
  }),
);

app.get(
  "/notifications/unread-count",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = requireViewer(req).sub;

    const count = await prisma.notification.count({
      where: {
        userId,
        readAt: null,
      },
    });

    res.json({ count });
  }),
);

app.patch(
  "/notifications/:notificationId/read",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = requireViewer(req).sub;
    const { notificationId } = notificationIdParamsSchema.parse(req.params);

    const result = await prisma.notification.updateMany({
      where: {
        id: notificationId,
        userId,
      },
      data: {
        readAt: new Date(),
      },
    });

    if (result.count === 0) {
      throw new AppError("Notification not found", 404);
    }

    res.status(204).send();
  }),
);

app.patch(
  "/notifications/read-all",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = requireViewer(req).sub;

    await prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
      },
      data: {
        readAt: new Date(),
      },
    });

    res.status(204).send();
  }),
);

app.get(
  "/stream",
  asyncHandler(async (req, res) => {
    const viewer = getOptionalViewer(req);
    if (!viewer) {
      throw new AppError("Unauthorized", 401);
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const client = {
      write: (chunk: string) => {
        res.write(chunk);
      },
      end: () => {
        res.end();
      },
    };

    const clients = streamClients.get(viewer.sub) ?? new Set();
    clients.add(client);
    streamClients.set(viewer.sub, clients);

    client.write(toSse("connected", {
      connectedAt: new Date().toISOString(),
    }));

    const heartbeat = setInterval(() => {
      client.write(": heartbeat\n\n");
    }, 20000);

    req.on("close", () => {
      clearInterval(heartbeat);
      removeClient(viewer.sub, client);
      client.end();
    });
  }),
);

app.use(notFoundHandler);
app.use(errorHandler);

let server: ReturnType<typeof app.listen> | undefined;

async function bootstrap() {
  await rabbit.subscribe(
    "notification-service-events",
    [
      "user.followed",
      "interaction.comment.created",
      "interaction.like.created",
      "interaction.bookmark.created",
      "post.published",
    ],
    async (envelope) => {
      await handleEvent(envelope);
    },
  );

  server = app.listen(env.SERVICE_PORT, () => {
    logger.info(`Notification service listening on port ${env.SERVICE_PORT}`);
  });
}

async function handleEvent(envelope: RabbitMessageEnvelope) {
  switch (envelope.eventType) {
    case "user.followed": {
      const payload = followEventSchema.parse(envelope.payload);
      if (payload.followerId !== payload.targetUserId) {
        await createNotification(
          payload.targetUserId,
          payload.followerId,
          "FOLLOWED",
          payload,
        );
      }
      return;
    }
    case "interaction.comment.created": {
      const payload = commentEventSchema.parse(envelope.payload);
      if (payload.authorId !== payload.postAuthorId) {
        await createNotification(
          payload.postAuthorId,
          payload.authorId,
          "COMMENT",
          payload,
        );
      }
      return;
    }
    case "interaction.like.created": {
      const payload = likeEventSchema.parse(envelope.payload);
      if (payload.actorId !== payload.postAuthorId) {
        await createNotification(payload.postAuthorId, payload.actorId, "LIKE", payload);
      }
      return;
    }
    case "interaction.bookmark.created": {
      const payload = bookmarkEventSchema.parse(envelope.payload);
      if (payload.actorId !== payload.postAuthorId) {
        await createNotification(payload.postAuthorId, payload.actorId, "BOOKMARK", payload);
      }
      return;
    }
    case "post.published": {
      const payload = publishedEventSchema.parse(envelope.payload);
      const followers = await prisma.follow.findMany({
        where: { followingId: payload.authorId },
        select: { followerId: true },
      });

      for (const follower of followers) {
        await createNotification(follower.followerId, payload.authorId, "NEW_POST", payload);
      }
      return;
    }
    default:
      logger.info(`Ignored event ${envelope.eventType}`);
  }
}

async function createNotification(
  userId: string,
  actorId: string | undefined,
  type: string,
  payload: unknown,
) {
  const notification = await prisma.notification.create({
    data: {
      userId,
      actorId,
      type,
      payload: payload as object,
    },
    select: {
      id: true,
      type: true,
      payload: true,
      readAt: true,
      createdAt: true,
      actor: {
        select: {
          id: true,
          username: true,
          avatar: true,
        },
      },
    },
  });

  const clients = streamClients.get(userId);
  if (clients) {
    const chunk = toSse("notification", notification);
    for (const client of clients) {
      client.write(chunk);
    }
  }
}

function removeClient(userId: string, client: { write: (chunk: string) => void; end: () => void }) {
  const clients = streamClients.get(userId);
  if (!clients) {
    return;
  }

  clients.delete(client);
  if (clients.size === 0) {
    streamClients.delete(userId);
  }
}

function toSse(event: string, payload: unknown) {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function requireViewer(req: unknown): JwtUserPayload {
  const user = (req as AuthenticatedRequest).user;
  if (!user) {
    throw new AppError("Unauthorized", 401);
  }

  return user;
}

function getOptionalViewer(req: unknown) {
  const request = req as {
    headers?: { authorization?: string };
    query?: { accessToken?: string | string[] };
  };

  const authorization = request.headers?.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    const queryToken = request.query?.accessToken;

    if (typeof queryToken !== "string" || queryToken.length === 0) {
      return undefined;
    }

    try {
      return verifyAccessToken(queryToken, env.JWT_ACCESS_SECRET);
    } catch {
      return undefined;
    }
  }

  try {
    return verifyAccessToken(authorization.slice("Bearer ".length), env.JWT_ACCESS_SECRET);
  } catch {
    return undefined;
  }
}

async function shutdown() {
  server?.close();
  await rabbit.close();
  await prisma.$disconnect();
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
  void shutdown();
});

void bootstrap();
