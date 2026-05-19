import { PostStatus, PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  AppError,
  asyncHandler,
  authenticate,
  buildPaginationMeta,
  createLogger,
  createRedisClient,
  createServiceApp,
  errorHandler,
  getOrSetCache,
  notFoundHandler,
  parsePagination,
  RabbitMQClient,
  type AuthenticatedRequest,
} from "@articlex/core";

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  SERVICE_PORT: z.coerce.number().default(4005),
  JWT_ACCESS_SECRET: z.string().min(16),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
  FEED_CACHE_TTL_SECONDS: z.coerce.number().default(60),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("feed-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const redis = createRedisClient(env.REDIS_URL, logger);
const app = createServiceApp({ serviceName: "feed-service", logger });

const basePostSelect = {
  id: true,
  title: true,
  slug: true,
  excerpt: true,
  content: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  publishedAt: true,
  author: {
    select: {
      id: true,
      username: true,
      avatar: true,
    },
  },
  category: {
    select: {
      id: true,
      name: true,
      slug: true,
    },
  },
  postTags: {
    select: {
      tag: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
  _count: {
    select: {
      likes: true,
      comments: true,
      bookmarks: true,
    },
  },
};

const trendingQuerySchema = z.object({
  windowHours: z
    .coerce
    .number()
    .int()
    .min(12)
    .max(24 * 14)
    .default(72),
});

app.get(
  "/trending",
  asyncHandler(async (req, res) => {
    const pagination = parsePagination(req.query as Record<string, unknown>);
    const { windowHours } = trendingQuerySchema.parse(req.query);

    const cacheKey = `feed:trending:window:${windowHours}:page:${pagination.page}:limit:${pagination.limit}`;

    const data = await getOrSetCache(redis, cacheKey, env.FEED_CACHE_TTL_SECONDS, async () => {
      const [rows, totalItems] = await Promise.all([
        prisma.$queryRaw<Array<{ id: string; score: number }>>`
          SELECT p.id,
            (
              COUNT(DISTINCT l.id) * 4
              + COUNT(DISTINCT c.id) * 3
              + GREATEST(
                0,
                (${windowHours} - EXTRACT(EPOCH FROM (NOW() - COALESCE(p."publishedAt", p."createdAt"))) / 3600)
              )
            )::float AS score
          FROM "Post" AS p
          LEFT JOIN "Like" AS l ON l."postId" = p.id
          LEFT JOIN "Comment" AS c ON c."postId" = p.id
          WHERE p."status" = CAST('PUBLISHED' AS "PostStatus")
            AND COALESCE(p."publishedAt", p."createdAt") > NOW() - (${windowHours} || ' hours')::interval
          GROUP BY p.id
          ORDER BY score DESC, COALESCE(p."publishedAt", p."createdAt") DESC
          OFFSET ${pagination.skip}
          LIMIT ${pagination.limit}
        `,
        prisma.post.count({
          where: {
            status: PostStatus.PUBLISHED,
            OR: [
              {
                publishedAt: {
                  gt: new Date(Date.now() - windowHours * 60 * 60 * 1000),
                },
              },
              {
                publishedAt: null,
                createdAt: {
                  gt: new Date(Date.now() - windowHours * 60 * 60 * 1000),
                },
              },
            ],
          },
        }),
      ]);

      const orderedIds = rows.map((row) => row.id);
      if (orderedIds.length === 0) {
        const [latestTotalItems, latestPosts] = await prisma.$transaction([
          prisma.post.count({ where: { status: PostStatus.PUBLISHED } }),
          prisma.post.findMany({
            where: { status: PostStatus.PUBLISHED },
            skip: pagination.skip,
            take: pagination.limit,
            orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
            select: basePostSelect,
          }),
        ]);

        return {
          items: latestPosts.map(serializePost),
          pagination: buildPaginationMeta(pagination, latestTotalItems),
        };
      }

      const posts = await prisma.post.findMany({
        where: {
          id: {
            in: orderedIds,
          },
        },
        select: basePostSelect,
      });

      const postById = new Map(posts.map((post) => [post.id, post]));

      return {
        items: orderedIds
          .map((id) => postById.get(id))
          .filter((post): post is NonNullable<typeof post> => Boolean(post))
          .map(serializePost),
        pagination: buildPaginationMeta(pagination, totalItems),
      };
    });

    res.json(data);
  }),
);

app.get(
  "/following",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewerId = requireViewerId(req);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const cacheKey = `feed:following:user:${viewerId}:page:${pagination.page}:limit:${pagination.limit}`;

    const data = await getOrSetCache(redis, cacheKey, env.FEED_CACHE_TTL_SECONDS, async () => {
      const followingIds = await prisma.follow.findMany({
        where: {
          followerId: viewerId,
        },
        select: {
          followingId: true,
        },
      });

      const authors = followingIds.map((item) => item.followingId);
      if (authors.length === 0) {
        return {
          items: [],
          pagination: buildPaginationMeta(pagination, 0),
        };
      }

      const where = {
        status: PostStatus.PUBLISHED,
        authorId: {
          in: authors,
        },
      };

      const [totalItems, items] = await prisma.$transaction([
        prisma.post.count({ where }),
        prisma.post.findMany({
          where,
          skip: pagination.skip,
          take: pagination.limit,
          orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
          select: basePostSelect,
        }),
      ]);

      return {
        items: items.map(serializePost),
        pagination: buildPaginationMeta(pagination, totalItems),
      };
    });

    res.json(data);
  }),
);

app.get(
  "/personalized",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewerId = requireViewerId(req);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const cacheKey = `feed:personalized:user:${viewerId}:page:${pagination.page}:limit:${pagination.limit}`;

    const data = await getOrSetCache(redis, cacheKey, env.FEED_CACHE_TTL_SECONDS, async () => {
      const followingIds = await prisma.follow.findMany({
        where: {
          followerId: viewerId,
        },
        select: {
          followingId: true,
        },
      });

      const interactedTags = await prisma.$queryRaw<Array<{ tagId: string; interactions: number }>>`
        SELECT pt."tagId" AS "tagId",
          COUNT(*)::int AS interactions
        FROM "PostTag" AS pt
        INNER JOIN "Post" AS p ON p.id = pt."postId"
        LEFT JOIN "Like" AS l
          ON l."postId" = p.id
          AND l."userId" = ${viewerId}
        LEFT JOIN "Bookmark" AS b
          ON b."postId" = p.id
          AND b."userId" = ${viewerId}
        LEFT JOIN "Comment" AS c
          ON c."postId" = p.id
          AND c."authorId" = ${viewerId}
        WHERE l.id IS NOT NULL OR b.id IS NOT NULL OR c.id IS NOT NULL
        GROUP BY pt."tagId"
        ORDER BY interactions DESC
        LIMIT 5
      `;

      const authorIds = followingIds.map((item) => item.followingId);
      const tagIds = interactedTags.map((item) => item.tagId);

      const where = {
        status: PostStatus.PUBLISHED,
        OR: [
          ...(authorIds.length > 0
            ? [
                {
                  authorId: {
                    in: authorIds,
                  },
                },
              ]
            : []),
          ...(tagIds.length > 0
            ? [
                {
                  postTags: {
                    some: {
                      tagId: {
                        in: tagIds,
                      },
                    },
                  },
                },
              ]
            : []),
          {
            authorId: viewerId,
          },
        ],
      };

      const [totalItems, items] = await prisma.$transaction([
        prisma.post.count({ where }),
        prisma.post.findMany({
          where,
          skip: pagination.skip,
          take: pagination.limit,
          orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
          select: basePostSelect,
        }),
      ]);

      return {
        items: items.map(serializePost),
        pagination: buildPaginationMeta(pagination, totalItems),
      };
    });

    res.json(data);
  }),
);

app.get(
  "/for-you",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    req.url = "/personalized";
    res.redirect(307, req.url);
  }),
);

app.use(notFoundHandler);
app.use(errorHandler);

let server: ReturnType<typeof app.listen> | undefined;

async function bootstrap() {
  try {
    await redis.connect();
  } catch (error) {
    logger.warn(`Redis connect failed: ${String(error)}`);
  }

  await rabbit.subscribe(
    "feed-service-cache-invalidation",
    [
      "post.created",
      "post.updated",
      "post.deleted",
      "post.published",
      "interaction.like.created",
      "interaction.like.removed",
      "interaction.comment.created",
      "interaction.comment.deleted",
      "user.followed",
      "user.unfollowed",
    ],
    async () => {
      await invalidateFeedCache();
    },
  );

  server = app.listen(env.SERVICE_PORT, () => {
    logger.info(`Feed service listening on port ${env.SERVICE_PORT}`);
  });
}

async function invalidateFeedCache() {
  const keys = await redis.keys("feed:*");
  if (keys.length > 0) {
    await redis.del(...keys);
    logger.info(`Invalidated ${keys.length} feed cache entries`);
  }
}

async function shutdown() {
  server?.close();
  await rabbit.close();
  await redis.quit();
  await prisma.$disconnect();
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
  void shutdown();
});

void bootstrap();

function requireViewerId(req: unknown) {
  const userId = (req as AuthenticatedRequest).user?.sub;

  if (!userId) {
    throw new AppError("Unauthorized", 401);
  }

  return userId;
}

function serializePost(post: {
  postTags: Array<{ tag: { id: string; name: string } }>;
  [key: string]: unknown;
}) {
  return {
    ...post,
    tags: post.postTags.map((item) => item.tag),
  };
}
