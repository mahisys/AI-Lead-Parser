import express, { Router } from "express";
import multer from "multer";

import { handleLogin, handleLogout, handleMe, requireAuth, requireSameOrigin } from "./auth.js";
import { SUPPORTED_MIME_TYPES, config } from "./config.js";
import { extractLeads } from "./extract.js";
import type { ExtractionError, ExtractionResult } from "../shared/lead.js";

/** A rejected upload is the caller's mistake, not a server fault — see the error handler. */
export class UnsupportedFileTypeError extends Error {}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxFileBytes, files: config.maxFiles },
  fileFilter: (_req, file, cb) => {
    if (SUPPORTED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(
        new UnsupportedFileTypeError(
          `Unsupported file type: ${file.mimetype}. Upload JPEG, PNG, GIF, WebP, or PDF.`,
        ),
      );
    }
  },
});

export const router = Router();

/** Liveness for the hosting platform. Deliberately says nothing about the app. */
router.get("/health", (_req, res) => {
  res.json({ ok: true });
});

/* --- authentication -------------------------------------------------------- */

// A small JSON body limit: the login route is the one unauthenticated write, so
// it should not accept anything large enough to be worth throwing at it.
const loginBody = express.json({ limit: "1kb" });

router.post("/auth/login", requireSameOrigin, loginBody, handleLogin);
router.post("/auth/logout", requireSameOrigin, handleLogout);
router.get("/auth/me", handleMe);

/* --- everything below requires a session ----------------------------------- */

router.use(requireAuth);

router.get("/config", (_req, res) => {
  res.json({ model: config.model });
});

/**
 * Reads uploaded pages and returns the leads found. The server holds nothing:
 * files live in memory for the length of the request, and the extracted leads
 * are the response body. Everything after this point happens in the browser.
 */
router.post("/extract", requireSameOrigin, upload.array("files"), async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (files.length === 0) {
    res.status(400).json({ error: "No files uploaded." });
    return;
  }

  const results: ExtractionResult[] = [];
  const errors: ExtractionError[] = [];

  // Pages are processed concurrently — each one is an independent request and a
  // stack of directory pages should not be walked serially.
  const settled = await Promise.allSettled(
    files.map((file) =>
      extractLeads({
        fileName: file.originalname,
        mimeType: file.mimetype,
        data: file.buffer,
      }),
    ),
  );

  settled.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") {
      results.push(outcome.value);
    } else {
      errors.push({
        sourceFile: files[index].originalname,
        error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
      });
    }
  });

  res.json({ model: config.model, results, errors });
});
