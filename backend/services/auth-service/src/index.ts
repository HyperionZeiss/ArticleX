import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { OAuth2Client } from "google-auth-library";
import { PrismaClient, UserRole } from "@prisma/client";
import { z } from "zod";
import {
  AppError,
  asyncHandler,
  authenticate,
  authorizeRoles,
  createLogger,
  createServiceApp,
  createTokenPair,
  errorHandler,
  notFoundHandler,
  RabbitMQClient,
  verifyRefreshToken,
  type AuthenticatedRequest,
  type JwtConfig,
} from "@articlex/core";

const optionalEnvString = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().min(1).optional(),
);

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  SERVICE_PORT: z.coerce.number().default(4001),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_ACCESS_TTL: z.string().default("15m"),
  JWT_REFRESH_TTL: z.string().default("7d"),
  RABBITMQ_URL: z.string().default("amqp://localhost:5672"),
  RABBITMQ_EXCHANGE: z.string().default("articlex.events"),
  GOOGLE_CLIENT_ID: optionalEnvString,
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: optionalEnvString,
  APP_PUBLIC_URL: z.string().url().default("http://localhost:8080"),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().min(5).max(120).default(30),
  ACCOUNT_DELETE_CODE_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(180),
  ACCOUNT_DELETE_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(20).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
  LOGIN_OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(600).default(180),
  LOGIN_OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  TRUSTED_DEVICE_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  RESEND_API_KEY: optionalEnvString,
  MAIL_FROM: z.string().min(3).default("ArticleX <onboarding@resend.dev>"),
});

const env = envSchema.parse(process.env);
const prisma = new PrismaClient();
const logger = createLogger("auth-service");
const rabbit = new RabbitMQClient(env.RABBITMQ_URL, env.RABBITMQ_EXCHANGE, logger);
const app = createServiceApp({ serviceName: "auth-service", logger });
const googleClientId = env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? env.GOOGLE_CLIENT_ID;
const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null;

const jwtConfig: JwtConfig = {
  accessSecret: env.JWT_ACCESS_SECRET,
  refreshSecret: env.JWT_REFRESH_SECRET,
  accessExpiresIn: env.JWT_ACCESS_TTL as JwtConfig["accessExpiresIn"],
  refreshExpiresIn: env.JWT_REFRESH_TTL as JwtConfig["refreshExpiresIn"],
};

const registerSchema = z.object({
  email: z.string().email(),
  username: z.string().min(3).max(40),
  password: z.string().min(8).max(64),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const loginOtpSchema = z.object({
  challengeId: z.string().min(8),
  code: z.string().regex(/^\d{6}$/, "OTP must be a 6 digit code"),
});

const loginOtpResendSchema = z.object({
  challengeId: z.string().min(8),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(20),
});

const googleLoginSchema = z.object({
  credential: z.string().min(20),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().min(32),
  password: z.string().min(8).max(64),
});

const accountDeletionConfirmSchema = z.object({
  challengeId: z.string().min(8),
  code: z.string().regex(/^\d{6}$/, "Verification code must be 6 digits"),
});

app.post(
  "/register",
  asyncHandler(async (req, res) => {
    const input = registerSchema.parse(req.body);

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ email: input.email }, { username: input.username }],
      },
      select: { id: true },
    });

    if (existingUser) {
      throw new AppError("Email or username is already in use", 409);
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    const user = await prisma.user.create({
      data: {
        email: input.email,
        username: input.username,
        passwordHash,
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

    const tokens = issueTokens(user);

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(tokens.refreshToken),
        expiresAt: getExpiryFromTtl(env.JWT_REFRESH_TTL),
        userId: user.id,
      },
    });

    await rabbit.publish("user.registered", {
      userId: user.id,
      email: user.email,
      username: user.username,
    });

    res.status(201).json({ user, tokens });
  }),
);

app.post(
  "/login",
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);
    const email = input.email.toLowerCase();

    await assertLoginAllowed(email, req);

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        bio: true,
        avatar: true,
        createdAt: true,
        deactivatedAt: true,
        passwordHash: true,
      },
    });

    if (!user) {
      await recordFailedLogin(email, req);
      throw new AppError("Invalid credentials", 401);
    }

    if (user.deactivatedAt) {
      throw new AppError("This account is deactivated", 403);
    }

    if (!user.passwordHash) {
      await recordFailedLogin(email, req, user.id);
      throw new AppError("Use Google sign in for this account", 401);
    }

    const isPasswordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!isPasswordValid) {
      await recordFailedLogin(email, req, user.id);
      throw new AppError("Invalid credentials", 401);
    }

    await clearLoginAttempts(email, req);

    const trustedDevice = await getTrustedDevice(req, user.id);
    if (!trustedDevice) {
      await prisma.loginOtpChallenge.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
          expiresAt: {
            gt: new Date(),
          },
        },
        data: {
          usedAt: new Date(),
        },
      });

      const code = createOtpCode();
      const challenge = await prisma.loginOtpChallenge.create({
        data: {
          codeHash: hashToken(code),
          expiresAt: new Date(Date.now() + env.LOGIN_OTP_TTL_SECONDS * 1000),
          userId: user.id,
        },
        select: { id: true },
      });

      await sendLoginOtpEmail({
        code,
        email: user.email,
        ttlSeconds: env.LOGIN_OTP_TTL_SECONDS,
        username: user.username,
      });

      res.status(202).json({
        requiresOtp: true,
        challengeId: challenge.id,
        expiresInSeconds: env.LOGIN_OTP_TTL_SECONDS,
        email: maskEmail(user.email),
      });
      return;
    }

    await prisma.trustedDevice.update({
      where: { id: trustedDevice.id },
      data: { lastSeenAt: new Date() },
    });

    const session = await createSession(user);
    res.json(session);
  }),
);

app.post(
  "/login/verify-otp",
  asyncHandler(async (req, res) => {
    const input = loginOtpSchema.parse(req.body);

    const challenge = await prisma.loginOtpChallenge.findUnique({
      where: { id: input.challengeId },
      select: {
        id: true,
        codeHash: true,
        expiresAt: true,
        attempts: true,
        usedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            role: true,
            bio: true,
            avatar: true,
            createdAt: true,
          },
        },
      },
    });

    if (
      !challenge ||
      challenge.usedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      throw new AppError("OTP is invalid or expired", 401);
    }

    if (challenge.attempts >= env.LOGIN_OTP_MAX_ATTEMPTS) {
      await prisma.loginOtpChallenge.update({
        where: { id: challenge.id },
        data: { usedAt: new Date() },
      });
      throw new AppError("Too many incorrect OTP attempts. Please sign in again.", 429);
    }

    if (challenge.codeHash !== hashToken(input.code)) {
      const nextAttempts = challenge.attempts + 1;
      const shouldInvalidateChallenge = nextAttempts >= env.LOGIN_OTP_MAX_ATTEMPTS;
      await prisma.loginOtpChallenge.update({
        where: { id: challenge.id },
        data: {
          attempts: nextAttempts,
          ...(shouldInvalidateChallenge ? { usedAt: new Date() } : {}),
        },
      });

      if (shouldInvalidateChallenge) {
        throw new AppError("Too many incorrect OTP attempts. Please sign in again.", 429);
      }

      throw new AppError("OTP is invalid or expired", 401);
    }

    const deviceToken = crypto.randomBytes(32).toString("hex");
    const deviceHash = hashToken(deviceToken);
    const deviceExpiresAt = new Date(
      Date.now() + env.TRUSTED_DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000,
    );

    const session = await prisma.$transaction(async (tx) => {
      await tx.loginOtpChallenge.update({
        where: { id: challenge.id },
        data: { usedAt: new Date() },
      });

      await tx.trustedDevice.upsert({
        where: {
          userId_deviceHash: {
            userId: challenge.user.id,
            deviceHash,
          },
        },
        update: {
          expiresAt: deviceExpiresAt,
          lastSeenAt: new Date(),
        },
        create: {
          deviceHash,
          expiresAt: deviceExpiresAt,
          userId: challenge.user.id,
        },
      });

      const tokens = issueTokens(challenge.user);
      await tx.refreshToken.create({
        data: {
          tokenHash: hashToken(tokens.refreshToken),
          expiresAt: getExpiryFromTtl(env.JWT_REFRESH_TTL),
          userId: challenge.user.id,
        },
      });

      return {
        user: challenge.user,
        tokens,
      };
    });

    setTrustedDeviceCookie(res, deviceToken);
    res.json(session);
  }),
);

app.post(
  "/google",
  asyncHandler(async (req, res) => {
    if (!googleClient || !googleClientId) {
      throw new AppError("Google sign in is not configured", 500);
    }

    const input = googleLoginSchema.parse(req.body);
    let ticket;
    try {
      ticket = await googleClient.verifyIdToken({
        idToken: input.credential,
        audience: googleClientId,
      });
    } catch {
      throw new AppError("Google sign in could not be verified", 401);
    }
    const payload = ticket.getPayload();

    if (!payload?.sub || !payload.email || !payload.email_verified) {
      throw new AppError("Google account could not be verified", 401);
    }

    const email = payload.email.toLowerCase();
    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ googleId: payload.sub }, { email }],
      },
      select: {
        id: true,
        email: true,
        username: true,
        role: true,
        bio: true,
        avatar: true,
        createdAt: true,
        deactivatedAt: true,
        googleId: true,
      },
    });

    if (existingUser?.deactivatedAt) {
      throw new AppError("This account is deactivated", 403);
    }

    const user = existingUser
      ? await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            googleId: existingUser.googleId ?? payload.sub,
            avatar: existingUser.avatar ?? payload.picture,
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
        })
      : await prisma.user.create({
          data: {
            email,
            username: await generateUniqueUsername(payload.name ?? email.split("@")[0]),
            passwordHash: null,
            googleId: payload.sub,
            authProvider: "google",
            avatar: payload.picture,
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

    const tokens = issueTokens(user);

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(tokens.refreshToken),
        expiresAt: getExpiryFromTtl(env.JWT_REFRESH_TTL),
        userId: user.id,
      },
    });

    if (!existingUser) {
      await rabbit.publish("user.registered", {
        userId: user.id,
        email: user.email,
        username: user.username,
      });
    }

    res.json({ user, tokens });
  }),
);

app.post(
  "/password/forgot",
  asyncHandler(async (req, res) => {
    const input = forgotPasswordSchema.parse(req.body);
    const email = input.email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        username: true,
        passwordHash: true,
      },
    });

    if (user?.passwordHash) {
      await prisma.passwordResetToken.updateMany({
        where: {
          userId: user.id,
          usedAt: null,
          expiresAt: {
            gt: new Date(),
          },
        },
        data: {
          usedAt: new Date(),
        },
      });

      const resetToken = crypto.randomBytes(32).toString("hex");
      const resetUrl = new URL("/reset-password", env.APP_PUBLIC_URL);
      resetUrl.searchParams.set("token", resetToken);

      await prisma.passwordResetToken.create({
        data: {
          tokenHash: hashToken(resetToken),
          expiresAt: new Date(Date.now() + env.PASSWORD_RESET_TTL_MINUTES * 60 * 1000),
          userId: user.id,
        },
      });

      await sendPasswordResetEmail({
        email: user.email,
        resetUrl: resetUrl.toString(),
        ttlMinutes: env.PASSWORD_RESET_TTL_MINUTES,
        username: user.username,
      });
    }

    res.json({
      message: "If that email exists, password reset instructions have been sent.",
    });
  }),
);

app.post(
  "/password/reset",
  asyncHandler(async (req, res) => {
    const input = resetPasswordSchema.parse(req.body);
    const tokenHash = hashToken(input.token);

    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        expiresAt: true,
        usedAt: true,
        userId: true,
      },
    });

    if (!resetToken || resetToken.usedAt || resetToken.expiresAt.getTime() <= Date.now()) {
      throw new AppError("Password reset link is invalid or expired", 400);
    }

    const passwordHash = await bcrypt.hash(input.password, 12);

    await prisma.$transaction([
      prisma.user.update({
        where: { id: resetToken.userId },
        data: {
          passwordHash,
          authProvider: "email",
        },
      }),
      prisma.passwordResetToken.update({
        where: { id: resetToken.id },
        data: {
          usedAt: new Date(),
        },
      }),
      prisma.refreshToken.updateMany({
        where: {
          userId: resetToken.userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      }),
    ]);

    res.json({ message: "Password has been reset. You can sign in now." });
  }),
);

app.post(
  "/login/resend-otp",
  asyncHandler(async (req, res) => {
    const input = loginOtpResendSchema.parse(req.body);

    const previousChallenge = await prisma.loginOtpChallenge.findUnique({
      where: { id: input.challengeId },
      select: {
        id: true,
        usedAt: true,
        userId: true,
        user: {
          select: {
            email: true,
            username: true,
            deactivatedAt: true,
          },
        },
      },
    });

    if (!previousChallenge || previousChallenge.usedAt) {
      throw new AppError("OTP session is no longer valid. Please sign in again.", 401);
    }

    if (previousChallenge.user.deactivatedAt) {
      throw new AppError("This account is deactivated", 403);
    }

    const code = createOtpCode();
    const nextChallenge = await prisma.$transaction(async (tx) => {
      await tx.loginOtpChallenge.updateMany({
        where: {
          userId: previousChallenge.userId,
          usedAt: null,
        },
        data: {
          usedAt: new Date(),
        },
      });

      return tx.loginOtpChallenge.create({
        data: {
          codeHash: hashToken(code),
          expiresAt: new Date(Date.now() + env.LOGIN_OTP_TTL_SECONDS * 1000),
          userId: previousChallenge.userId,
        },
        select: { id: true },
      });
    });

    await sendLoginOtpEmail({
      code,
      email: previousChallenge.user.email,
      ttlSeconds: env.LOGIN_OTP_TTL_SECONDS,
      username: previousChallenge.user.username,
    });

    res.status(202).json({
      requiresOtp: true,
      challengeId: nextChallenge.id,
      expiresInSeconds: env.LOGIN_OTP_TTL_SECONDS,
      email: maskEmail(previousChallenge.user.email),
    });
  }),
);

app.post(
  "/refresh",
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);

    let payload;
    try {
      payload = verifyRefreshToken(refreshToken, env.JWT_REFRESH_SECRET);
    } catch {
      throw new AppError("Invalid refresh token", 401);
    }

    const tokenHash = hashToken(refreshToken);
    const storedToken = await prisma.refreshToken.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        userId: true,
        revokedAt: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            email: true,
            username: true,
            role: true,
            bio: true,
            avatar: true,
            createdAt: true,
            deactivatedAt: true,
          },
        },
      },
    });

    if (
      !storedToken ||
      storedToken.revokedAt ||
      storedToken.expiresAt.getTime() <= Date.now() ||
      storedToken.user.id !== payload.sub ||
      storedToken.user.deactivatedAt
    ) {
      throw new AppError("Refresh token is no longer valid", 401);
    }

    await prisma.refreshToken.update({
      where: { id: storedToken.id },
      data: { revokedAt: new Date() },
    });

    const tokens = issueTokens(storedToken.user);

    await prisma.refreshToken.create({
      data: {
        tokenHash: hashToken(tokens.refreshToken),
        expiresAt: getExpiryFromTtl(env.JWT_REFRESH_TTL),
        userId: storedToken.user.id,
      },
    });

    res.json({
      user: {
        id: storedToken.user.id,
        email: storedToken.user.email,
        username: storedToken.user.username,
        role: storedToken.user.role,
        bio: storedToken.user.bio,
        avatar: storedToken.user.avatar,
        createdAt: storedToken.user.createdAt,
      },
      tokens,
    });
  }),
);

app.post(
  "/logout",
  asyncHandler(async (req, res) => {
    const { refreshToken } = refreshSchema.parse(req.body);

    await prisma.refreshToken.updateMany({
      where: {
        tokenHash: hashToken(refreshToken),
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    res.status(204).send();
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
        deactivatedAt: true,
      },
    });

    if (!user) {
      throw new AppError("User not found", 404);
    }

    if (user.deactivatedAt) {
      throw new AppError("This account is deactivated", 403);
    }

    res.json({
      user: {
        id: user.id,
        email: user.email,
        username: user.username,
        role: user.role,
        bio: user.bio,
        avatar: user.avatar,
        createdAt: user.createdAt,
      },
    });
  }),
);

app.post(
  "/account/deactivate",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.sub;
    if (!userId) {
      throw new AppError("Unauthorized", 401);
    }

    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { deactivatedAt: new Date() },
      }),
      prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.trustedDevice.deleteMany({
        where: { userId },
      }),
    ]);

    res.json({ message: "Account has been deactivated." });
  }),
);

app.post(
  "/account/deletion/request",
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
        deactivatedAt: true,
      },
    });

    if (!user || user.deactivatedAt) {
      throw new AppError("Account is not active", 403);
    }

    await prisma.accountDeletionChallenge.updateMany({
      where: {
        userId,
        usedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      data: { usedAt: new Date() },
    });

    const code = createOtpCode();
    const challenge = await prisma.accountDeletionChallenge.create({
      data: {
        codeHash: hashToken(code),
        expiresAt: new Date(Date.now() + env.ACCOUNT_DELETE_CODE_TTL_SECONDS * 1000),
        userId,
      },
      select: { id: true },
    });

    await sendAccountDeletionEmail({
      code,
      email: user.email,
      ttlSeconds: env.ACCOUNT_DELETE_CODE_TTL_SECONDS,
      username: user.username,
    });

    res.status(202).json({
      challengeId: challenge.id,
      email: maskEmail(user.email),
      expiresInSeconds: env.ACCOUNT_DELETE_CODE_TTL_SECONDS,
    });
  }),
);

app.post(
  "/account/deletion/confirm",
  authenticate(env.JWT_ACCESS_SECRET),
  asyncHandler(async (req, res) => {
    const userId = (req as AuthenticatedRequest).user?.sub;
    if (!userId) {
      throw new AppError("Unauthorized", 401);
    }

    const input = accountDeletionConfirmSchema.parse(req.body);
    const challenge = await prisma.accountDeletionChallenge.findUnique({
      where: { id: input.challengeId },
      select: {
        id: true,
        codeHash: true,
        expiresAt: true,
        attempts: true,
        usedAt: true,
        userId: true,
      },
    });

    if (
      !challenge ||
      challenge.userId !== userId ||
      challenge.usedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      throw new AppError("Verification code is invalid or expired", 401);
    }

    if (challenge.attempts >= env.ACCOUNT_DELETE_MAX_ATTEMPTS) {
      await prisma.accountDeletionChallenge.update({
        where: { id: challenge.id },
        data: { usedAt: new Date() },
      });
      throw new AppError("Too many incorrect verification attempts. Request a new code.", 429);
    }

    if (challenge.codeHash !== hashToken(input.code)) {
      const nextAttempts = challenge.attempts + 1;
      const shouldInvalidateChallenge = nextAttempts >= env.ACCOUNT_DELETE_MAX_ATTEMPTS;
      await prisma.accountDeletionChallenge.update({
        where: { id: challenge.id },
        data: {
          attempts: nextAttempts,
          ...(shouldInvalidateChallenge ? { usedAt: new Date() } : {}),
        },
      });

      if (shouldInvalidateChallenge) {
        throw new AppError("Too many incorrect verification attempts. Request a new code.", 429);
      }

      throw new AppError("Verification code is invalid or expired", 401);
    }

    await prisma.user.delete({
      where: { id: userId },
    });

    res.json({ message: "Account has been permanently deleted." });
  }),
);

app.get(
  "/admin/ping",
  authenticate(env.JWT_ACCESS_SECRET),
  authorizeRoles("ADMIN"),
  (_req, res) => {
    res.json({ ok: true, message: "Admin route reached" });
  },
);

app.use(notFoundHandler);
app.use(errorHandler);

const server = app.listen(env.SERVICE_PORT, () => {
  logger.info(`Auth service listening on port ${env.SERVICE_PORT}`);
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

function hashToken(token: string) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createOtpCode() {
  return crypto.randomInt(100000, 1000000).toString();
}

function normalizeIp(req: { ip?: string; socket?: { remoteAddress?: string } }) {
  return (req.ip ?? req.socket?.remoteAddress ?? "unknown").replace(/^::ffff:/, "");
}

function loginIdentifier(email: string, req: { ip?: string; socket?: { remoteAddress?: string } }) {
  return `${email.toLowerCase()}:${normalizeIp(req)}`;
}

async function assertLoginAllowed(
  email: string,
  req: { ip?: string; socket?: { remoteAddress?: string } },
) {
  const record = await prisma.loginRateLimit.findUnique({
    where: { identifierHash: hashToken(loginIdentifier(email, req)) },
    select: {
      lockedUntil: true,
    },
  });

  if (record?.lockedUntil && record.lockedUntil.getTime() > Date.now()) {
    throw new AppError(
      `Too many failed sign in attempts. Try again in ${minutesUntil(record.lockedUntil)} minute(s).`,
      429,
    );
  }
}

async function recordFailedLogin(
  email: string,
  req: { ip?: string; socket?: { remoteAddress?: string } },
  userId?: string,
) {
  const identifierHash = hashToken(loginIdentifier(email, req));
  const now = new Date();
  const current = await prisma.loginRateLimit.findUnique({
    where: { identifierHash },
    select: {
      failureCount: true,
      lockedUntil: true,
    },
  });

  const currentCount =
    current?.lockedUntil && current.lockedUntil.getTime() <= Date.now()
      ? 0
      : (current?.failureCount ?? 0);
  const nextFailureCount = currentCount + 1;
  const lockedUntil =
    nextFailureCount >= env.LOGIN_MAX_ATTEMPTS
      ? new Date(Date.now() + env.LOGIN_LOCK_MINUTES * 60 * 1000)
      : null;

  await prisma.loginRateLimit.upsert({
    where: { identifierHash },
    update: {
      failureCount: nextFailureCount,
      lastFailedAt: now,
      lockedUntil,
      userId,
    },
    create: {
      identifierHash,
      failureCount: nextFailureCount,
      lastFailedAt: now,
      lockedUntil,
      userId,
    },
  });
}

async function clearLoginAttempts(
  email: string,
  req: { ip?: string; socket?: { remoteAddress?: string } },
) {
  await prisma.loginRateLimit.deleteMany({
    where: { identifierHash: hashToken(loginIdentifier(email, req)) },
  });
}

function minutesUntil(date: Date) {
  return Math.max(1, Math.ceil((date.getTime() - Date.now()) / (60 * 1000)));
}

async function createSession(user: {
  id: string;
  email: string;
  username: string;
  role: UserRole;
  bio?: string | null;
  avatar?: string | null;
  createdAt?: Date;
}) {
  const tokens = issueTokens(user);

  await prisma.refreshToken.create({
    data: {
      tokenHash: hashToken(tokens.refreshToken),
      expiresAt: getExpiryFromTtl(env.JWT_REFRESH_TTL),
      userId: user.id,
    },
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
      bio: user.bio ?? null,
      avatar: user.avatar ?? null,
      createdAt: user.createdAt,
    },
    tokens,
  };
}

function getCookie(
  req: { headers: { cookie?: string | string[] } },
  name: string,
) {
  const rawCookie = Array.isArray(req.headers.cookie)
    ? req.headers.cookie.join("; ")
    : req.headers.cookie;

  if (!rawCookie) {
    return null;
  }

  const cookies = rawCookie.split(";").map((item) => item.trim());
  const prefix = `${name}=`;
  const match = cookies.find((cookie) => cookie.startsWith(prefix));

  return match ? decodeURIComponent(match.slice(prefix.length)) : null;
}

async function getTrustedDevice(
  req: { headers: { cookie?: string | string[] } },
  userId: string,
) {
  const deviceToken = getCookie(req, "articlex_device");
  if (!deviceToken) {
    return null;
  }

  return prisma.trustedDevice.findFirst({
    where: {
      userId,
      deviceHash: hashToken(deviceToken),
      expiresAt: {
        gt: new Date(),
      },
    },
    select: { id: true },
  });
}

function setTrustedDeviceCookie(
  res: { setHeader(name: string, value: string): void },
  deviceToken: string,
) {
  const maxAge = env.TRUSTED_DEVICE_TTL_DAYS * 24 * 60 * 60;
  const secure = env.APP_PUBLIC_URL.startsWith("https://") ? "; Secure" : "";
  const cookie = [
    `articlex_device=${encodeURIComponent(deviceToken)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
    secure,
  ]
    .filter(Boolean)
    .join("; ");

  res.setHeader("Set-Cookie", cookie);
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  if (!name || !domain) {
    return email;
  }

  const visible = name.slice(0, Math.min(2, name.length));
  return `${visible}${"*".repeat(Math.max(3, name.length - visible.length))}@${domain}`;
}

async function sendPasswordResetEmail({
  email,
  resetUrl,
  ttlMinutes,
  username,
}: {
  email: string;
  resetUrl: string;
  ttlMinutes: number;
  username: string;
}) {
  const subject = "Reset your ArticleX password";
  const html = renderPasswordResetEmail({ resetUrl, ttlMinutes, username });

  await sendTransactionalEmail({
    email,
    html,
    logMessage: `Password reset email provider is not configured. Reset link for ${email}: ${resetUrl}`,
    subject,
  });
}

async function sendLoginOtpEmail({
  code,
  email,
  ttlSeconds,
  username,
}: {
  code: string;
  email: string;
  ttlSeconds: number;
  username: string;
}) {
  const subject = "Your ArticleX sign in code";
  const html = renderLoginOtpEmail({ code, ttlSeconds, username });

  await sendTransactionalEmail({
    email,
    html,
    logMessage: `Email provider is not configured. Login OTP for ${email}: ${code}`,
    subject,
  });
}

async function sendAccountDeletionEmail({
  code,
  email,
  ttlSeconds,
  username,
}: {
  code: string;
  email: string;
  ttlSeconds: number;
  username: string;
}) {
  const subject = "Confirm ArticleX account deletion";
  const html = renderAccountDeletionEmail({ code, ttlSeconds, username });

  await sendTransactionalEmail({
    email,
    html,
    logMessage: `Email provider is not configured. Account deletion code for ${email}: ${code}`,
    subject,
  });
}

async function sendTransactionalEmail({
  email,
  html,
  logMessage,
  subject,
}: {
  email: string;
  html: string;
  logMessage: string;
  subject: string;
}) {
  if (!env.RESEND_API_KEY) {
    logger.info(logMessage);
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: email,
      subject,
      html,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    logger.error(`Email delivery failed: ${response.status} ${errorBody}`);
    throw new AppError("Could not send email", 502);
  }
}

function renderPasswordResetEmail({
  resetUrl,
  ttlMinutes,
  username,
}: {
  resetUrl: string;
  ttlMinutes: number;
  username: string;
}) {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f7f2ea;font-family:Arial,Helvetica,sans-serif;color:#111214;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ea;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #ded6ca;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;border-bottom:1px solid #eee7dc;">
                <div style="font-family:Georgia,serif;font-size:30px;font-weight:700;letter-spacing:-0.02em;">ArticleX</div>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 32px 30px;">
                <h1 style="margin:0 0 14px;font-family:Georgia,serif;font-size:32px;line-height:1.15;color:#111214;">Reset your password</h1>
                <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#4f5961;">Hi ${escapeHtml(username)}, we received a request to reset your ArticleX password.</p>
                <p style="margin:0 0 28px;font-size:15px;line-height:1.6;color:#687076;">This link expires in ${ttlMinutes} minutes. If you did not request it, you can safely ignore this email.</p>
                <a href="${resetUrl}" style="display:inline-block;background:#111214;color:#ffffff;text-decoration:none;border-radius:999px;padding:13px 22px;font-size:15px;font-weight:700;">Reset password</a>
                <p style="margin:28px 0 0;font-size:12px;line-height:1.6;color:#8a8f94;word-break:break-all;">${resetUrl}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function renderLoginOtpEmail({
  code,
  ttlSeconds,
  username,
}: {
  code: string;
  ttlSeconds: number;
  username: string;
}) {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f7f2ea;font-family:Arial,Helvetica,sans-serif;color:#111214;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ea;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #ded6ca;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;border-bottom:1px solid #eee7dc;">
                <div style="font-family:Georgia,serif;font-size:30px;font-weight:700;letter-spacing:-0.02em;">ArticleX</div>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 32px 30px;">
                <h1 style="margin:0 0 14px;font-family:Georgia,serif;font-size:32px;line-height:1.15;color:#111214;">Confirm this sign in</h1>
                <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#4f5961;">Hi ${escapeHtml(username)}, use this code to finish signing in to ArticleX from a new device.</p>
                <div style="margin:24px 0 18px;display:inline-block;background:#111214;color:#ffffff;border-radius:14px;padding:16px 22px;font-size:32px;letter-spacing:0.18em;font-weight:700;">${code}</div>
                <p style="margin:0;font-size:15px;line-height:1.6;color:#687076;">This code expires in ${ttlSeconds} seconds. If you did not try to sign in, change your password right away.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function renderAccountDeletionEmail({
  code,
  ttlSeconds,
  username,
}: {
  code: string;
  ttlSeconds: number;
  username: string;
}) {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f7f2ea;font-family:Arial,Helvetica,sans-serif;color:#111214;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f2ea;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #ded6ca;border-radius:18px;overflow:hidden;">
            <tr>
              <td style="padding:28px 32px;border-bottom:1px solid #eee7dc;">
                <div style="font-family:Georgia,serif;font-size:30px;font-weight:700;letter-spacing:-0.02em;">ArticleX</div>
              </td>
            </tr>
            <tr>
              <td style="padding:34px 32px 30px;">
                <h1 style="margin:0 0 14px;font-family:Georgia,serif;font-size:32px;line-height:1.15;color:#b42318;">Confirm account deletion</h1>
                <p style="margin:0 0 18px;font-size:16px;line-height:1.6;color:#4f5961;">Hi ${escapeHtml(username)}, enter this code in ArticleX to permanently delete your account.</p>
                <div style="margin:24px 0 18px;display:inline-block;background:#b42318;color:#ffffff;border-radius:14px;padding:16px 22px;font-size:32px;letter-spacing:0.18em;font-weight:700;">${code}</div>
                <p style="margin:0;font-size:15px;line-height:1.6;color:#687076;">This code expires in ${ttlSeconds} seconds. Deleting your account also removes your profile, posts, comments, likes, bookmarks, follows, and notifications.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function issueTokens(user: {
  id: string;
  email: string;
  username: string;
  role: UserRole;
}) {
  return createTokenPair(
    {
      sub: user.id,
      email: user.email,
      username: user.username,
      role: user.role,
    },
    jwtConfig,
  );
}

async function generateUniqueUsername(source: string) {
  const base = source
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28) || "writer";

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const username = attempt === 0 ? base : `${base}_${attempt}`;
    const existing = await prisma.user.findUnique({
      where: { username },
      select: { id: true },
    });

    if (!existing) {
      return username;
    }
  }

  return `${base}_${crypto.randomBytes(3).toString("hex")}`;
}

function getExpiryFromTtl(ttl: string) {
  const match = ttl.match(/^(\d+)([smhd])$/);
  if (!match) {
    return new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  }

  const value = Number(match[1]);
  const unit = match[2];
  const factorMap: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };

  return new Date(Date.now() + value * factorMap[unit]);
}
