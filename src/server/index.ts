import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import express, { type ErrorRequestHandler } from "express";
import multer from "multer";

import { userCount } from "./auth.js";
import { assertServerConfig, config } from "./config.js";
import { UnsupportedFileTypeError, router } from "./routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../../web/dist");

const app = express();

app.disable("x-powered-by");

// Platform proxies (Render, Fly) put the real client address in X-Forwarded-For.
// Without this every request appears to come from the proxy and per-IP login
// throttling collapses into a single shared bucket.
if (config.trustProxy) app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' blob: data:", // thumbnails are object URLs
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "object-src 'none'",
    ].join("; "),
  );
  if (config.isProduction) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

app.use("/api", router);

// An unknown /api path must not fall through to the SPA below — a fetch would
// otherwise get index.html with a 200 and fail on JSON parse.
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "No such endpoint." });
});

// In production the built SPA is served from the same origin; in dev Vite
// serves it on its own port and proxies /api here. The shell is public — it
// holds no secrets and has to render the login screen — while every API route
// behind it requires a session.
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(webDist, "index.html"));
  });
}

const handleErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof UnsupportedFileTypeError) {
    res.status(400).json({ error: error.message });
    return;
  }

  if (error instanceof multer.MulterError) {
    const message =
      error.code === "LIMIT_FILE_SIZE"
        ? `That file is over the ${Math.round(config.maxFileBytes / 1024 / 1024)} MB limit.`
        : error.code === "LIMIT_FILE_COUNT"
          ? `Upload at most ${config.maxFiles} files at a time.`
          : error.message;
    res.status(400).json({ error: message });
    return;
  }

  // Log the detail, return a generic message — internals should not reach the client.
  console.error("[server]", error);
  res.status(500).json({ error: "Unexpected server error." });
};

app.use(handleErrors);

assertServerConfig(userCount());

app.listen(config.port, () => {
  console.log(
    `[server] listening on http://localhost:${config.port} ` +
      `(model: ${config.model}, ${userCount()} account${userCount() === 1 ? "" : "s"})`,
  );
});
