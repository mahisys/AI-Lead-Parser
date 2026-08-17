import { Router } from "express";
import multer from "multer";

import { SUPPORTED_MIME_TYPES, config } from "./config.js";
import { extractLeads } from "./extract.js";
import { appendLeads, describeSheetError, getExistingKeys, getSheetStatus } from "./sheets.js";
import { emptyLead, type CapturedLead, type ExtractionError, type ExtractionResult } from "../shared/lead.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxFileBytes, files: config.maxFiles },
  fileFilter: (_req, file, cb) => {
    if (SUPPORTED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}. Upload JPEG, PNG, GIF, WebP, or PDF.`));
    }
  },
});

export const router = Router();

router.get("/health", (_req, res) => {
  res.json({ ok: true, model: config.model });
});

router.get("/sheets/status", async (_req, res) => {
  res.json(await getSheetStatus());
});

router.post("/extract", upload.array("files"), async (req, res) => {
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

  // Best effort: a sheet that is unreachable should not block extraction, it
  // just means the UI cannot flag duplicates this round.
  let existingKeys: string[] = [];
  try {
    existingKeys = await getExistingKeys();
  } catch {
    existingKeys = [];
  }

  res.json({ model: config.model, results, errors, existingKeys });
});

router.post("/leads/append", async (req, res) => {
  const body = req.body as { leads?: unknown; skipDuplicates?: unknown };

  if (!Array.isArray(body.leads) || body.leads.length === 0) {
    res.status(400).json({ error: "Send a non-empty `leads` array." });
    return;
  }

  const leads = body.leads.map(toCapturedLead);
  const skipDuplicates = body.skipDuplicates !== false;

  try {
    const result = await appendLeads(leads, { skipDuplicates });
    res.json(result);
  } catch (error) {
    res.status(502).json({ error: describeSheetError(error) });
  }
});

function toCapturedLead(raw: unknown): CapturedLead {
  const obj = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const base = emptyLead();

  const text = (key: string): string => (typeof obj[key] === "string" ? (obj[key] as string).trim() : "");

  return {
    ...base,
    fullName: text("fullName"),
    jobTitle: text("jobTitle"),
    company: text("company"),
    email: text("email"),
    phone: text("phone"),
    website: text("website"),
    address: text("address"),
    boothNumber: text("boothNumber"),
    categories: Array.isArray(obj.categories)
      ? obj.categories.filter((c): c is string => typeof c === "string").map((c) => c.trim()).filter(Boolean)
      : [],
    notes: text("notes"),
    confidence:
      obj.confidence === "high" || obj.confidence === "medium" || obj.confidence === "low"
        ? obj.confidence
        : "medium",
    sourceFile: text("sourceFile"),
    sourceKind:
      obj.sourceKind === "business_card" || obj.sourceKind === "directory_page" || obj.sourceKind === "other"
        ? obj.sourceKind
        : "other",
  };
}
