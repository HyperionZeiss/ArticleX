import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import slugify from "slugify";
import { PostStatus, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  AppError,
  asyncHandler,
  authenticate,
  authorizeRoles,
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
  SERVICE_PORT: z.coerce.number().default(4003),
  JWT_ACCESS_SECRET: z.string().min(16),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
  CLOUDINARY_URL: z.string().min(1).optional(),
  CLOUDINARY_FOLDER: z.string().min(1).default("articlex/dev"),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("post-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const app = createServiceApp({ serviceName: "post-service", logger });
const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype.startsWith("image/") || file.mimetype.startsWith("video/")) {
      callback(null, true);
      return;
    }

    callback(new AppError("Only image and video uploads are supported", 400));
  },
});

cloudinary.config({ secure: true });

type PostDbClient = PrismaClient | Prisma.TransactionClient;

const postSelect = {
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
      comments: true,
      likes: true,
      bookmarks: true,
    },
  },
} satisfies Prisma.PostSelect;

type PostPayload = Prisma.PostGetPayload<{ select: typeof postSelect }>;

const categorySchema = z
  .object({
    name: z.string().min(2).max(60),
    slug: z.string().min(2).max(80).optional(),
  })
  .nullable();

const createPostSchema = z.object({
  title: z.string().min(6).max(180),
  excerpt: z.string().max(320).optional().nullable(),
  content: z.string().min(20),
  status: z.nativeEnum(PostStatus).default(PostStatus.DRAFT),
  tags: z.array(z.string().min(1).max(32)).max(10).default([]),
  category: categorySchema.optional(),
});

const updatePostSchema = createPostSchema
  .pick({
    title: true,
    excerpt: true,
    content: true,
    status: true,
    tags: true,
    category: true,
  })
  .partial();

const createCategorySchema = z.object({
  name: z.string().min(2).max(60),
  slug: z.string().min(2).max(80).optional(),
});

const postIdParamsSchema = z.object({
  postId: z.string().cuid(),
});

const postSlugParamsSchema = z.object({
  slug: z.string().min(1),
});

const listPostsQuerySchema = z.object({
  status: z.nativeEnum(PostStatus).optional(),
  authorId: z.string().cuid().optional(),
  tag: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
});

const searchPostsQuerySchema = z.object({
  q: z.string().min(2),
});

app.post(
  "/media",
  authenticate(env.JWT_ACCESS_SECRET),
  handleSingleMediaUpload,
  asyncHandler(async (req, res) => {
    requireViewer(req);

    if (!env.CLOUDINARY_URL) {
      throw new AppError("Cloudinary is not configured", 500);
    }

    const file = (req as AuthenticatedRequest & { file?: Express.Multer.File }).file;

    if (!file) {
      throw new AppError("Upload file is required", 400);
    }

    const resourceType = file.mimetype.startsWith("video/") ? "video" : "image";
    const uploadResult = await uploadBufferToCloudinary(file, resourceType);

    res.status(201).json({
      media: {
        url: uploadResult.secure_url,
        publicId: uploadResult.public_id,
        resourceType: uploadResult.resource_type,
        format: uploadResult.format,
        bytes: uploadResult.bytes,
        width: uploadResult.width,
        height: uploadResult.height,
        originalFilename: file.originalname,
      },
    });
  }),
);

app.get(
  "/posts",
  asyncHandler(async (req, res) => {
    const filters = listPostsQuerySchema.parse(req.query);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const where: Prisma.PostWhereInput = {
      status: filters.status ?? PostStatus.PUBLISHED,
    };

    const viewer = getOptionalViewer(req);

    if (where.status === PostStatus.DRAFT) {
      if (!viewer) {
        throw new AppError("Draft posts require authentication", 401);
      }

      if (viewer.role !== "ADMIN") {
        if (filters.authorId && filters.authorId !== viewer.sub) {
          throw new AppError("You can only view your own drafts", 403);
        }

        where.authorId = viewer.sub;
      }
    } else if (filters.authorId) {
      where.authorId = filters.authorId;
    }

    if (filters.category) {
      where.category = {
        slug: slugify(filters.category, { lower: true, strict: true, trim: true }),
      };
    }

    if (filters.tag) {
      where.postTags = {
        some: {
          tag: {
            name: filters.tag.trim().toLowerCase(),
          },
        },
      };
    }

    const [totalItems, posts] = await prisma.$transaction([
      prisma.post.count({ where }),
      prisma.post.findMany({
        where,
        skip: pagination.skip,
        take: pagination.limit,
        orderBy: [{ publishedAt: "desc" }, { createdAt: "desc" }],
        select: postSelect,
      }),
    ]);

    res.json({
      items: posts.map(serializePost),
      pagination: buildPaginationMeta(pagination, totalItems),
    });
  }),
);

app.get(
  "/posts/search",
  asyncHandler(async (req, res) => {
    const { q } = searchPostsQuerySchema.parse(req.query);
    const pagination = parsePagination(req.query as Record<string, unknown>);

    const rows = await prisma.$queryRaw<Array<{ id: string; rank: number }>>`
      SELECT p.id,
        ts_rank(
          to_tsvector('english', coalesce(p.title, '') || ' ' || coalesce(p.content, '')),
          plainto_tsquery('english', ${q})
        ) AS rank
      FROM "Post" AS p
      WHERE p."status" = CAST('PUBLISHED' AS "PostStatus")
        AND to_tsvector('english', coalesce(p.title, '') || ' ' || coalesce(p.content, ''))
          @@ plainto_tsquery('english', ${q})
      ORDER BY rank DESC, COALESCE(p."publishedAt", p."createdAt") DESC
      OFFSET ${pagination.skip}
      LIMIT ${pagination.limit}
    `;

    const totalRows = await prisma.$queryRaw<Array<{ total: bigint }>>`
      SELECT COUNT(*)::bigint AS total
      FROM "Post" AS p
      WHERE p."status" = CAST('PUBLISHED' AS "PostStatus")
        AND to_tsvector('english', coalesce(p.title, '') || ' ' || coalesce(p.content, ''))
          @@ plainto_tsquery('english', ${q})
    `;

    const postIds = rows.map((item) => item.id);
    const posts =
      postIds.length > 0
        ? await prisma.post.findMany({
            where: { id: { in: postIds } },
            select: postSelect,
          })
        : [];

    const postById = new Map(posts.map((post) => [post.id, post]));
    const orderedPosts = postIds
      .map((id) => postById.get(id))
      .filter((post): post is PostPayload => Boolean(post));

    res.json({
      items: orderedPosts.map(serializePost),
      pagination: buildPaginationMeta(pagination, Number(totalRows[0]?.total ?? 0)),
    });
  }),
);

app.get(
  "/posts/:slug",
  asyncHandler(async (req, res) => {
    const { slug } = postSlugParamsSchema.parse(req.params);

    const post = await prisma.post.findUnique({
      where: { slug },
      select: postSelect,
    });

    if (!post) {
      throw new AppError("Post not found", 404);
    }

    if (post.status === PostStatus.DRAFT) {
      const viewer = getOptionalViewer(req);
      if (!viewer) {
        throw new AppError("Draft posts require authentication", 401);
      }

      assertCanManagePost(viewer, post.author.id);
    }

    res.json({ post: serializePost(post) });
  }),
);

app.post(
  "/posts",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const viewer = requireViewer(req);
    const input = createPostSchema.parse(req.body);

    const post = await prisma.$transaction(async (tx) => {
      const slug = await generateUniqueSlug(tx, input.title);
      const categoryId = await resolveCategoryId(tx, input.category);

      const created = await tx.post.create({
        data: {
          title: input.title,
          slug,
          excerpt: input.excerpt,
          content: input.content,
          status: input.status,
          publishedAt: input.status === PostStatus.PUBLISHED ? new Date() : null,
          authorId: viewer.sub,
          categoryId,
        },
        select: postSelect,
      });

      await syncPostTags(tx, created.id, input.tags);

      return tx.post.findUniqueOrThrow({
        where: { id: created.id },
        select: postSelect,
      });
    });

    await rabbit.publish("post.created", {
      postId: post.id,
      authorId: post.author.id,
      slug: post.slug,
      status: post.status,
      title: post.title,
    });

    if (post.status === PostStatus.PUBLISHED) {
      await rabbit.publish("post.published", {
        postId: post.id,
        authorId: post.author.id,
        slug: post.slug,
        title: post.title,
      });
    }

    res.status(201).json({ post: serializePost(post) });
  }),
);

app.patch(
  "/posts/:postId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);
    const input = updatePostSchema.parse(req.body);

    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        status: true,
        publishedAt: true,
      },
    });

    if (!existing) {
      throw new AppError("Post not found", 404);
    }

    assertCanManagePost(viewer, existing.authorId);

    const post = await prisma.$transaction(async (tx) => {
      const data: Prisma.PostUncheckedUpdateInput = {
        title: input.title,
        excerpt: input.excerpt,
        content: input.content,
      };

      if (input.title) {
        data.slug = await generateUniqueSlug(tx, input.title, postId);
      }

      if (input.status) {
        data.status = input.status;
        data.publishedAt =
          input.status === PostStatus.PUBLISHED
            ? existing.publishedAt ?? new Date()
            : null;
      }

      if (input.category !== undefined) {
        data.categoryId = await resolveCategoryId(tx, input.category);
      }

      await tx.post.update({
        where: { id: postId },
        data,
      });

      if (input.tags) {
        await syncPostTags(tx, postId, input.tags);
      }

      return tx.post.findUniqueOrThrow({
        where: { id: postId },
        select: postSelect,
      });
    });

    await rabbit.publish("post.updated", {
      postId: post.id,
      authorId: post.author.id,
      slug: post.slug,
      status: post.status,
      title: post.title,
    });

    if (post.status === PostStatus.PUBLISHED) {
      await rabbit.publish("post.published", {
        postId: post.id,
        authorId: post.author.id,
        slug: post.slug,
        title: post.title,
      });
    }

    res.json({ post: serializePost(post) });
  }),
);

app.post(
  "/posts/:postId/publish",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
      },
    });

    if (!existing) {
      throw new AppError("Post not found", 404);
    }

    assertCanManagePost(viewer, existing.authorId);

    const post = await prisma.post.update({
      where: { id: postId },
      data: {
        status: PostStatus.PUBLISHED,
        publishedAt: new Date(),
      },
      select: postSelect,
    });

    await rabbit.publish("post.published", {
      postId: post.id,
      authorId: post.author.id,
      slug: post.slug,
      title: post.title,
    });

    res.json({ post: serializePost(post) });
  }),
);

app.post(
  "/posts/:postId/unpublish",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
      },
    });

    if (!existing) {
      throw new AppError("Post not found", 404);
    }

    assertCanManagePost(viewer, existing.authorId);

    const post = await prisma.post.update({
      where: { id: postId },
      data: {
        status: PostStatus.DRAFT,
        publishedAt: null,
      },
      select: postSelect,
    });

    await rabbit.publish("post.updated", {
      postId: post.id,
      authorId: post.author.id,
      slug: post.slug,
      status: post.status,
      title: post.title,
    });

    res.json({ post: serializePost(post) });
  }),
);

app.delete(
  "/posts/:postId",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const { postId } = postIdParamsSchema.parse(req.params);
    const viewer = requireViewer(req);

    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        slug: true,
        title: true,
      },
    });

    if (!existing) {
      throw new AppError("Post not found", 404);
    }

    assertCanManagePost(viewer, existing.authorId);

    await prisma.post.delete({
      where: { id: postId },
    });

    await rabbit.publish("post.deleted", {
      postId: existing.id,
      authorId: existing.authorId,
      slug: existing.slug,
      title: existing.title,
    });

    res.status(204).send();
  }),
);

app.get(
  "/tags",
  asyncHandler(async (_req, res) => {
    const tags = await prisma.$queryRaw<
      Array<{ id: string; name: string; postCount: number }>
    >`
      SELECT t.id,
        t.name,
        COUNT(pt."postId")::int AS "postCount"
      FROM "Tag" AS t
      LEFT JOIN "PostTag" AS pt ON pt."tagId" = t.id
      GROUP BY t.id
      ORDER BY "postCount" DESC, t.name ASC
      LIMIT 50
    `;

    res.json({ tags });
  }),
);

app.get(
  "/categories",
  asyncHandler(async (_req, res) => {
    const categories = await prisma.$queryRaw<
      Array<{ id: string; name: string; slug: string; postCount: number }>
    >`
      SELECT c.id,
        c.name,
        c.slug,
        COUNT(p.id)::int AS "postCount"
      FROM "Category" AS c
      LEFT JOIN "Post" AS p ON p."categoryId" = c.id
      GROUP BY c.id
      ORDER BY "postCount" DESC, c.name ASC
      LIMIT 50
    `;

    res.json({ categories });
  }),
);

app.post(
  "/categories",
  authenticate(env.JWT_ACCESS_SECRET),
  authorizeRoles("ADMIN"),
  asyncHandler(async (req, res) => {
    const input = createCategorySchema.parse(req.body);
    const slug = slugify(input.slug ?? input.name, {
      lower: true,
      strict: true,
      trim: true,
    });

    const category = await prisma.category.upsert({
      where: { slug },
      update: {
        name: input.name,
      },
      create: {
        name: input.name,
        slug,
      },
    });

    res.status(201).json({ category });
  }),
);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(env.SERVICE_PORT, () => {
  logger.info(`Post service listening on port ${env.SERVICE_PORT}`);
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

function serializePost(post: PostPayload) {
  return {
    ...post,
    tags: post.postTags.map((item) => item.tag),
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

function assertCanManagePost(viewer: JwtUserPayload, postAuthorId: string) {
  if (viewer.role === "ADMIN") {
    return;
  }

  if (viewer.sub !== postAuthorId) {
    throw new AppError("You do not have permission to manage this post", 403);
  }
}

async function generateUniqueSlug(
  db: PostDbClient,
  title: string,
  excludePostId?: string,
): Promise<string> {
  const baseSlug = slugify(title, {
    lower: true,
    strict: true,
    trim: true,
  }) || "post";

  let candidate = baseSlug;
  let suffix = 1;

  while (true) {
    const existing = await db.post.findFirst({
      where: {
        slug: candidate,
        ...(excludePostId ? { id: { not: excludePostId } } : {}),
      },
      select: { id: true },
    });

    if (!existing) {
      return candidate;
    }

    candidate = `${baseSlug}-${suffix}`;
    suffix += 1;
  }
}

async function resolveCategoryId(
  tx: Prisma.TransactionClient,
  category: z.infer<typeof categorySchema> | undefined,
) {
  if (category === undefined) {
    return undefined;
  }

  if (category === null) {
    return null;
  }

  const slug = slugify(category.slug ?? category.name, {
    lower: true,
    strict: true,
    trim: true,
  });

  const resolved = await tx.category.upsert({
    where: { slug },
    update: {
      name: category.name,
    },
    create: {
      name: category.name,
      slug,
    },
    select: {
      id: true,
    },
  });

  return resolved.id;
}

async function syncPostTags(
  tx: Prisma.TransactionClient,
  postId: string,
  rawTags: string[],
) {
  const tags = Array.from(
    new Set(
      rawTags
        .map((tag) => tag.trim().toLowerCase())
        .filter((tag) => tag.length > 0),
    ),
  );

  await tx.postTag.deleteMany({ where: { postId } });

  for (const name of tags) {
    const tag = await tx.tag.upsert({
      where: { name },
      update: {},
      create: { name },
      select: { id: true },
    });

    await tx.postTag.create({
      data: {
        postId,
        tagId: tag.id,
      },
    });
  }
}

function handleSingleMediaUpload(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  mediaUpload.single("file")(req, res, (error) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      next(new AppError(error.message, 400));
      return;
    }

    next(error);
  });
}

function uploadBufferToCloudinary(
  file: Express.Multer.File,
  resourceType: "image" | "video",
) {
  return new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: `${env.CLOUDINARY_FOLDER}/${resourceType}s`,
        resource_type: resourceType,
        use_filename: true,
        unique_filename: true,
      },
      (error, result) => {
        if (error || !result) {
          reject(error ?? new Error("Cloudinary upload failed"));
          return;
        }

        resolve(result);
      },
    );

    stream.end(file.buffer);
  });
}
