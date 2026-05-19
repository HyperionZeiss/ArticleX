import { createLogger as createWinstonLogger, format, transports } from "winston";

export function createLogger(serviceName: string) {
  return createWinstonLogger({
    level: process.env.LOG_LEVEL ?? "info",
    defaultMeta: { service: serviceName },
    format: format.combine(format.timestamp(), format.json()),
    transports: [
      new transports.Console({
        format: format.combine(format.colorize(), format.simple()),
      }),
    ],
  });
}
