import { PostStatus, PrismaClient } from "@prisma/client";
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
} from "@articlex/core";

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  SERVICE_PORT: z.coerce.number().default(4004),
  JWT_ACCESS_SECRET: z.string().min(16),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("interaction-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const app = createServiceApp({ serviceName: "interaction-service", logger });

const postIdParamsSchema = z.object({
  postId: z.string().cuid(),
});

const commentIdParamsSchema = z.object({
  commentId: z.string().cuid(),
});

const commentInputSchema = z.object({
  content: z.string().min(1).max(2000),
  parentId: z.string().cuid().optional().nullable(),
});

const readBookmarksQuerySchema = z.object({
  includeDrafts: z
    .string()
    .optional()
    .transform((value) => value === "true"),
});

app.get(
  "/posts/:postId/comments",
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const pagination = parsePagination(req.query as Record<string, unknown>);
    const viewer = getOptionalViewer(req);
    const where = { postId, parentId: null };

    const [totalItems, items] = await prisma.$transaction([
      prisma.comment.count({ where }),
      prisma.comment.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: buildCommentSelect(viewer?.sub),
      }),
    ]);

    res.json({
      items: items.map(serializeComment),
      pagination: buildPaginationMeta(pagination, totalItems),
    });
  }),
);

app.post(
  "/posts/:postId/comments",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const input = commentInputSchema.parse(req.body);
    const viewer = requireViewer(req);

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        authorId: true,
      },
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && post.authorId !== viewer.sub) {
      throw new AppError("Cannot comment on unpublished post", 403);
    }

    if (input.parentId) {
      const parent = await prisma.comment.findUnique({
        where: { id: input.parentId },
        select: {
          id: true,
          postId: true,
          parentId: true,
        },
      });

      if (!parent || parent.postId !== postId) {
        throw new AppError("Parent comment not found", 404);
      }

      if (parent.parentId) {
        throw new AppError("Replies can only be added to top-level comments", 400);
      }
    }

    const comment = await prisma.comment.create({
      data: {
        postId,
        content: input.content,
        authorId: viewer.sub,
        parentId: input.parentId ?? null,
      },
      select: buildCommentSelect(viewer.sub),
    });

    await rabbit.publish("interaction.comment.created", {
      commentId: comment.id,
      postId,
      authorId: viewer.sub,
      postAuthorId: post.authorId,
      parentId: input.parentId ?? null,
      contentPreview: input.content.slice(0, 120),
    });

    res.status(201).json({ comment: serializeComment(comment) });
  }),
);

app.patch(
  "/comments/:commentId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { commentId } = commentIdParamsSchema.parse(req.params);
    const input = commentInputSchema.parse(req.body);
    const viewer = requireViewer(req);

    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        authorId: true,
      },
    });

    if (!comment) {
      throw new AppError("Comment not found", 404);
    }

    assertCanManageResource(viewer, comment.authorId, "comment");

    const updated = await prisma.comment.update({
      where: { id: commentId },
      data: {
        content: input.content,
      },
      select: {
        id: true,
        content: true,
        createdAt: true,
        updatedAt: true,
        author: {
          select: {
            id: true,
            username: true,
            avatar: true,
          },
        },
      },
    });

    res.json({ comment: updated });
  }),
);

app.delete(
  "/comments/:commentId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { commentId } = commentIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        authorId: true,
        postId: true,
      },
    });

    if (!comment) {
      throw new AppError("Comment not found", 404);
    }

    assertCanManageResource(viewer, comment.authorId, "comment");

    await prisma.comment.delete({ where: { id: commentId } });

    await rabbit.publish("interaction.comment.deleted", {
      commentId,
      postId: comment.postId,
      actorId: viewer.sub,
    });

    res.status(204).send();
  }),
);

app.post(
  "/comments/:commentId/claps",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { commentId } = commentIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const comment = await prisma.comment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        postId: true,
        post: {
          select: {
            authorId: true,
            status: true,
          },
        },
      },
    });

    if (!comment) {
      throw new AppError("Comment not found", 404);
    }

    if (comment.post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && comment.post.authorId !== viewer.sub) {
      throw new AppError("Cannot clap on unpublished post comments", 403);
    }

    await prisma.commentClap.upsert({
      where: {
        userId_commentId: {
          userId: viewer.sub,
          commentId,
        },
      },
      create: {
        userId: viewer.sub,
        commentId,
      },
      update: {},
    });

    const count = await prisma.commentClap.count({ where: { commentId } });

    res.status(201).json({ clapped: true, count });
  }),
);

app.delete(
  "/comments/:commentId/claps",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { commentId } = commentIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    await prisma.commentClap.deleteMany({
      where: {
        userId: viewer.sub,
        commentId,
      },
    });

    const count = await prisma.commentClap.count({ where: { commentId } });

    res.json({ clapped: false, count });
  }),
);

app.get(
  "/me/responses",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewer = requireViewer(req);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const where = {
      authorId: viewer.sub,
      post: {
        status: PostStatus.PUBLISHED,
      },
    };

    const [totalItems, items] = await prisma.$transaction([
      prisma.comment.count({ where }),
      prisma.comment.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          content: true,
          createdAt: true,
          updatedAt: true,
          post: {
            select: {
              id: true,
              title: true,
              slug: true,
              publishedAt: true,
              author: {
                select: {
                  id: true,
                  username: true,
                  avatar: true,
                },
              },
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

app.post(
  "/posts/:postId/likes",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        authorId: true,
      },
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && post.authorId !== viewer.sub) {
      throw new AppError("Cannot like unpublished post", 403);
    }

    const existing = await prisma.like.findUnique({
      where: {
        userId_postId: {
          userId: viewer.sub,
          postId,
        },
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      return res.json({ liked: true });
    }

    await prisma.like.create({
      data: {
        userId: viewer.sub,
        postId,
      },
    });

    await rabbit.publish("interaction.like.created", {
      postId,
      actorId: viewer.sub,
      postAuthorId: post.authorId,
    });

    return res.status(201).json({ liked: true });
  }),
);

app.delete(
  "/posts/:postId/likes",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const deleted = await prisma.like.deleteMany({
      where: {
        userId: viewer.sub,
        postId,
      },
    });

    if (deleted.count > 0) {
      await rabbit.publish("interaction.like.removed", {
        postId,
        actorId: viewer.sub,
      });
    }

    res.status(204).send();
  }),
);

app.get(
  "/posts/:postId/likes/count",
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);

    const count = await prisma.like.count({
      where: {
        postId,
      },
    });

    res.json({ count });
  }),
);

app.get(
  "/me/stats",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewer = requireViewer(req);
    const now = new Date();
    const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

    const ownPublishedPost = {
      authorId: viewer.sub,
      status: PostStatus.PUBLISHED,
    };

    const [views, reads, followers] = await prisma.$transaction([
      prisma.postView.count({
        where: {
          viewAt: { gte: periodStart },
          userId: { not: viewer.sub },
          post: ownPublishedPost,
        },
      }),
      prisma.readHistory.count({
        where: {
          readAt: { gte: periodStart },
          userId: { not: viewer.sub },
          post: ownPublishedPost,
        },
      }),
      prisma.follow.count({
        where: {
          followingId: viewer.sub,
        },
      }),
    ]);

    res.json({
      period: {
        start: periodStart.toISOString(),
        end: now.toISOString(),
      },
      stats: {
        views,
        reads,
        followers,
        subscribers: 0,
      },
    });
  }),
);

app.post(
  "/posts/:postId/view",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        authorId: true,
      },
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && post.authorId !== viewer.sub) {
      throw new AppError("Cannot track unpublished post", 403);
    }

    const postView = await prisma.postView.upsert({
      where: {
        userId_postId: {
          userId: viewer.sub,
          postId,
        },
      },
      update: {
        viewAt: new Date(),
      },
      create: {
        userId: viewer.sub,
        postId,
      },
      select: {
        id: true,
        viewAt: true,
      },
    });

    res.status(201).json({ postView });
  }),
);

app.post(
  "/posts/:postId/read",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        authorId: true,
      },
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && post.authorId !== viewer.sub) {
      throw new AppError("Cannot track unpublished post", 403);
    }

    const readHistory = await prisma.readHistory.upsert({
      where: {
        userId_postId: {
          userId: viewer.sub,
          postId,
        },
      },
      update: {
        readAt: new Date(),
      },
      create: {
        userId: viewer.sub,
        postId,
      },
      select: {
        id: true,
        readAt: true,
      },
    });

    res.status(201).json({ readHistory });
  }),
);

app.get(
  "/me/read-history",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewer = requireViewer(req);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const where = {
      userId: viewer.sub,
      post: {
        status: PostStatus.PUBLISHED,
      },
    };

    const [totalItems, items] = await prisma.$transaction([
      prisma.readHistory.count({ where }),
      prisma.readHistory.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { readAt: "desc" },
        select: {
          id: true,
          readAt: true,
          post: {
            select: {
              id: true,
              title: true,
              slug: true,
              excerpt: true,
              content: true,
              status: true,
              createdAt: true,
              publishedAt: true,
              author: {
                select: {
                  id: true,
                  username: true,
                  avatar: true,
                },
              },
              _count: {
                select: {
                  likes: true,
                  comments: true,
                  bookmarks: true,
                },
              },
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

app.post(
  "/posts/:postId/bookmarks",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const post = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        status: true,
        authorId: true,
      },
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT && viewer.role !== "ADMIN" && post.authorId !== viewer.sub) {
      throw new AppError("Cannot bookmark unpublished post", 403);
    }

    const existing = await prisma.bookmark.findUnique({
      where: {
        userId_postId: {
          userId: viewer.sub,
          postId,
        },
      },
      select: {
        id: true,
      },
    });

    if (existing) {
      return res.json({ bookmarked: true });
    }

    await prisma.bookmark.create({
      data: {
        userId: viewer.sub,
        postId,
      },
    });

    await rabbit.publish("interaction.bookmark.created", {
      postId,
      actorId: viewer.sub,
      postAuthorId: post.authorId,
    });

    return res.status(201).json({ bookmarked: true });
  }),
);

app.delete(
  "/posts/:postId/bookmarks",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const deleted = await prisma.bookmark.deleteMany({
      where: {
        userId: viewer.sub,
        postId,
      },
    });

    if (deleted.count > 0) {
      await rabbit.publish("interaction.bookmark.removed", {
        postId,
        actorId: viewer.sub,
      });
    }

    res.status(204).send();
  }),
);

app.get(
  "/me/bookmarks",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewer = requireViewer(req);
    const pagination = parsePagination(req.query as Record<string, unknown>);
    const options = readBookmarksQuerySchema.parse(req.query);

    const where = {
      userId: viewer.sub,
      ...(options.includeDrafts
        ? {}
        : {
            post: {
              status: PostStatus.PUBLISHED,
            },
          }),
    };

    const [totalItems, items] = await prisma.$transaction([
      prisma.bookmark.count({ where }),
      prisma.bookmark.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          createdAt: true,
          post: {
            select: {
              id: true,
              title: true,
              slug: true,
              excerpt: true,
              content: true,
              status: true,
              createdAt: true,
              publishedAt: true,
              author: {
                select: {
                  id: true,
                  username: true,
                  avatar: true,
                },
              },
              _count: {
                select: {
                  likes: true,
                  comments: true,
                },
              },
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
  "/posts/:postId/me-state",
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = getOptionalViewer(req);

    if (!viewer) {
      return res.json({ liked: false, bookmarked: false });
    }

    const [liked, bookmarked] = await prisma.$transaction([
      prisma.like.findUnique({
        where: {
          userId_postId: {
            userId: viewer.sub,
            postId,
          },
        },
        select: { id: true },
      }),
      prisma.bookmark.findUnique({
        where: {
          userId_postId: {
            userId: viewer.sub,
            postId,
          },
        },
        select: { id: true },
      }),
    ]);

    return res.json({
      liked: Boolean(liked),
      bookmarked: Boolean(bookmarked),
    });
  }),
);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(env.SERVICE_PORT, () => {
  logger.info(`Interaction service listening on port ${env.SERVICE_PORT}`);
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

type SerializableComment = {
  claps?: Array<{ id: string }>;
  replies?: SerializableComment[];
  [key: string]: unknown;
};

function buildFlatCommentSelect(viewerId?: string) {
  return {
    id: true,
    content: true,
    createdAt: true,
    updatedAt: true,
    parentId: true,
    author: {
      select: {
        id: true,
        username: true,
        avatar: true,
      },
    },
    _count: {
      select: {
        claps: true,
        replies: true,
      },
    },
    claps: {
      where: {
        userId: viewerId ?? "__anonymous__",
      },
      select: {
        id: true,
      },
      take: 1,
    },
  } as const;
}

function buildCommentSelect(viewerId?: string) {
  return {
    ...buildFlatCommentSelect(viewerId),
    replies: {
      orderBy: {
        createdAt: "asc",
      },
      take: 50,
      select: buildFlatCommentSelect(viewerId),
    },
  } as const;
}

function serializeComment(comment: SerializableComment): Omit<SerializableComment, "claps"> & { clapped: boolean } {
  const { claps, replies, ...rest } = comment;

  return {
    ...rest,
    clapped: (claps?.length ?? 0) > 0,
    replies: replies?.map(serializeComment) ?? [],
  };
}

function requireViewer(req: unknown): JwtUserPayload {
  const user = (req as AuthenticatedRequest).user;

  if (!user) {
    throw new AppError("Unauthorized", 401);
  }

  return user;
}

function getOptionalViewer(req: unknown) {
  const authorization = (req as { headers?: { authorization?: string } }).headers
    ?.authorization;

  if (!authorization?.startsWith("Bearer ")) {
    return undefined;
  }

  try {
    return verifyAccessToken(authorization.slice("Bearer ".length), env.JWT_ACCESS_SECRET);
  } catch {
    return undefined;
  }
}

function assertCanManageResource(
  viewer: JwtUserPayload,
  ownerId: string,
  resourceName: string,
) {
  if (viewer.role === "ADMIN") {
    return;
  }

  if (viewer.sub !== ownerId) {
    throw new AppError(`You cannot manage this ${resourceName}`, 403);
  }
}
