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
  type AuthenticatedRequest,
} from "@articlex/core";

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  SERVICE_PORT: z.coerce.number().default(4002),
  JWT_ACCESS_SECRET: z.string().min(16),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("user-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const app = createServiceApp({ serviceName: "user-service", logger });

const profileUpdateSchema = z.object({
  username: z.string().min(3).max(40).optional(),
  bio: z.string().max(300).optional().nullable(),
  avatar: z
    .string()
    .max(900_000)
    .refine(
      (value) =>
        value.startsWith("data:image/jpeg;base64,") ||
        value.startsWith("data:image/png;base64,") ||
        value.startsWith("data:image/webp;base64,") ||
        z.string().url().safeParse(value).success,
      "Avatar must be an image data URL or a valid URL",
    )
    .optional()
    .nullable(),
});

const userIdParamSchema = z.object({
  userId: z.string().cuid(),
});

app.get(
  "/profile/:username",
  asyncHandler(async (req, res) => {
    const username = z.string().min(3).parse(req.params.username);

    const profile = await prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        bio: true,
        avatar: true,
        createdAt: true,
        _count: {
          select: {
            followers: true,
            following: true,
            posts: true,
          },
        },
      },
    });

    if (!profile) {
      throw new AppError("Profile not found", 404);
    }

    res.json({ profile });
  }),
);

app.get(
  "/me",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.sub;
    if (!userId) {
      throw new AppError("Unauthorized", 401);
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        bio: true,
        avatar: true,
        createdAt: true,
        _count: {
          select: {
            followers: true,
            following: true,
            posts: true,
          },
        },
      },
    });

    if (!user) {
      throw new AppError("User not found", 404);
    }

    res.json({ user });
  }),
);

app.patch(
  "/me",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.sub;
    if (!userId) {
      throw new AppError("Unauthorized", 401);
    }

    const input = profileUpdateSchema.parse(req.body);

    if (input.username) {
      const conflict = await prisma.user.findFirst({
        where: {
          username: input.username,
          id: { not: userId },
        },
        select: { id: true },
      });

      if (conflict) {
        throw new AppError("Username is already in use", 409);
      }
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        username: input.username,
        bio: input.bio,
        avatar: input.avatar,
      },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        bio: true,
        avatar: true,
        createdAt: true,
      },
    });

    res.json({ user: updated });
  }),
);

app.post(
  "/follow/:userId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const followerId = (req as AuthenticatedRequest).user?.sub;
    if (!followerId) {
      throw new AppError("Unauthorized", 401);
    }

    const { userId: targetUserId } = userIdParamSchema.parse(req.params);

    if (targetUserId === followerId) {
      throw new AppError("You cannot follow yourself", 400);
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });

    if (!targetUser) {
      throw new AppError("Target user not found", 404);
    }

    await prisma.follow.upsert({
      where: {
        followerId_followingId: {
          followerId,
          followingId: targetUserId,
        },
      },
      create: {
        followerId,
        followingId: targetUserId,
      },
      update: {},
    });

    await rabbit.publish("user.followed", {
      followerId,
      targetUserId,
    });

    res.status(201).json({ success: true, targetUserId });
  }),
);

app.delete(
  "/follow/:userId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const followerId = (req as AuthenticatedRequest).user?.sub;
    if (!followerId) {
      throw new AppError("Unauthorized", 401);
    }

    const { userId: targetUserId } = userIdParamSchema.parse(req.params);

    await prisma.follow.deleteMany({
      where: {
        followerId,
        followingId: targetUserId,
      },
    });

    await rabbit.publish("user.unfollowed", {
      followerId,
      targetUserId,
    });

    res.status(204).send();
  }),
);

app.get(
  "/:userId/followers",
  asyncHandler(async (req, res) => {
    const { userId } = userIdParamSchema.parse(req.params);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const [totalItems, items] = await prisma.$transaction([
      prisma.follow.count({ where: { followingId: userId } }),
      prisma.follow.findMany({
        where: { followingId: userId },
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: {
          createdAt: true,
          follower: {
            select: {
              id: true,
              username: true,
              bio: true,
              avatar: true,
            },
          },
        },
      }),
    ]);

    res.json({
      items,
      pagination: buildPaginationMeta(pagination, totalItems),
    });
  }),
);

app.get(
  "/:userId/following",
  asyncHandler(async (req, res) => {
    const { userId } = userIdParamSchema.parse(req.params);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const [totalItems, items] = await prisma.$transaction([
      prisma.follow.count({ where: { followerId: userId } }),
      prisma.follow.findMany({
        where: { followerId: userId },
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: {
          createdAt: true,
          following: {
            select: {
              id: true,
              username: true,
              bio: true,
              avatar: true,
            },
          },
        },
      }),
    ]);

    res.json({
      items,
      pagination: buildPaginationMeta(pagination, totalItems),
    });
  }),
);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(env.SERVICE_PORT, () => {
  logger.info(`User service listening on port ${env.SERVICE_PORT}`);
});

async function shutdown() {
  server.close();
  await rabbit.close();
  await prisma.$disconnect();
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
  void shutdown();
});
