import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import express, { type ErrorRequestHandler } from "express";
import multer from "multer";

import { assertServerConfig, config } from "./config.js";
import { router } from "./routes.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../../web/dist");

const app = express();

app.use(express.json({ limit: "2mb" }));
app.use("/api", router);

// In production the built SPA is served from the same origin; in dev Vite
// serves it on its own port and proxies /api here.
if (existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(webDist, "index.html"));
  });
}

const handleErrors: ErrorRequestHandler = (error, _req, res, _next) => {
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

  console.error("[server]", error);
  res.status(500).json({ error: error instanceof Error ? error.message : "Unexpected server error." });
};

app.use(handleErrors);

assertServerConfig();

app.listen(config.port, () => {
  console.log(`[server] listening on http://localhost:${config.port} (model: ${config.model})`);
});
