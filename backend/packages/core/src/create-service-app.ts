import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import morgan from "morgan";
import { collectDefaultMetrics, register } from "prom-client";
import type { Express } from "express";
import type { Logger } from "winston";

collectDefaultMetrics();

export interface ServiceAppOptions {
  serviceName: string;
  logger: Logger;
}

export function createServiceApp(options: ServiceAppOptions): Express {
  const app = express();

  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 300,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  app.use(
    morgan("combined", {
      stream: {
        write: (message) => {
          options.logger.info(message.trim());
        },
      },
    }),
  );

  app.get("/health", (_req, res) => {
    res.json({
      service: options.serviceName,
      status: "ok",
      uptime: process.uptime(),
      now: new Date().toISOString(),
    });
  });

  app.get("/metrics", async (_req, res) => {
    res.setHeader("Content-Type", register.contentType);
    const metrics = await register.metrics();
    res.end(metrics);
  });

  return app;
}
