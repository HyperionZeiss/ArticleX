import { randomUUID } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt, { type SignOptions } from "jsonwebtoken";
import { AppError } from "./errors";

export type UserRole = "USER" | "ADMIN";

export interface JwtUserPayload {
  sub: string;
  email: string;
  username: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  user?: JwtUserPayload;
}

export interface JwtConfig {
  accessSecret: string;
  refreshSecret: string;
  accessExpiresIn: SignOptions["expiresIn"];
  refreshExpiresIn: SignOptions["expiresIn"];
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

export function createTokenPair(
  payload: JwtUserPayload,
  config: JwtConfig,
): TokenPair {
  const accessToken = jwt.sign(payload, config.accessSecret, {
    expiresIn: config.accessExpiresIn,
  });

  const refreshToken = jwt.sign({ ...payload, jti: randomUUID() }, config.refreshSecret, {
    expiresIn: config.refreshExpiresIn,
  });

  return { accessToken, refreshToken };
}

export function verifyAccessToken(token: string, secret: string): JwtUserPayload {
  return jwt.verify(token, secret) as JwtUserPayload;
}

export function verifyRefreshToken(token: string, secret: string): JwtUserPayload {
  return jwt.verify(token, secret) as JwtUserPayload;
}

export function authenticate(secret: string): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;

    if (!header?.startsWith("Bearer ")) {
      return next(new AppError("Missing bearer token", 401));
    }

    const token = header.slice("Bearer ".length);

    try {
      const payload = verifyAccessToken(token, secret);
      (req as AuthenticatedRequest).user = payload;
      return next();
    } catch {
      return next(new AppError("Invalid or expired token", 401));
    }
  };
}

export function authorizeRoles(...allowedRoles: UserRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user;

    if (!user) {
      return next(new AppError("Unauthorized", 401));
    }

    if (!allowedRoles.includes(user.role)) {
      return next(new AppError("Forbidden", 403));
    }

    return next();
  };
}
