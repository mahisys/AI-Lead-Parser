import Anthropic from "@anthropic-ai/sdk";

import { config } from "./config.js";
import type { Confidence, ExtractionResult, Lead, SourceKind } from "../shared/lead.js";

const client = new Anthropic();

/**
 * JSON Schema handed to the model via `output_config.format`. This is the
 * source of truth for the extraction contract; `normalizeResult` below coerces
 * whatever comes back into the shared `Lead` type.
 *
 * Every field is required with an empty-string convention for "not present" —
 * nullable unions are supported but a single concrete type keeps the model's
 * behaviour more predictable on dense directory pages.
 */
const EXTRACTION_SCHEMA = {
  type: "object",
  properties: {
    source_kind: {
      type: "string",
      enum: ["business_card", "directory_page", "other"],
      description:
        "business_card for a single printed contact card; directory_page for an expo/trade-show " +
        "exhibitor listing page containing multiple organizations; other for anything else.",
    },
    page_summary: {
      type: "string",
      description: "One sentence describing what this page is, for the human reviewer.",
    },
    warnings: {
      type: "array",
      description:
        "Problems a human should know about: unreadable regions, glare, cut-off edges, a listing " +
        "that continues onto another page. Empty array when the capture is clean.",
      items: { type: "string" },
    },
    leads: {
      type: "array",
      description: "One entry per distinct contact or exhibiting organization on the page.",
      items: {
        type: "object",
        properties: {
          fullName: {
            type: "string",
            description: "Person's full name as printed. Empty string if the listing names no person.",
          },
          jobTitle: { type: "string", description: "Job title or role as printed." },
          company: { type: "string", description: "Organization name as printed." },
          email: {
            type: "string",
            description:
              "Email address exactly as printed. Never construct one from a name and a domain.",
          },
          phone: {
            type: "string",
            description:
              "Primary phone number. Normalize to E.164 (+countrycode...) only when the country " +
              "code is printed or unambiguous from the address; otherwise keep it as printed.",
          },
          website: { type: "string", description: "Website or domain as printed." },
          address: {
            type: "string",
            description: "Postal address on one line, comma separated, as printed.",
          },
          boothNumber: {
            type: "string",
            description:
              "Stand/booth identifier from an exhibitor listing, e.g. 'Hall 3, B-214'. Empty for business cards.",
          },
          categories: {
            type: "array",
            description:
              "Product or sector tags the directory assigns to this exhibitor. Empty array if none are printed.",
            items: { type: "string" },
          },
          notes: {
            type: "string",
            description:
              "Anything a human should verify — an unclear digit, a handwritten annotation, a " +
              "second phone number, a tagline worth keeping. Empty string when there is nothing to add.",
          },
          confidence: {
            type: "string",
            enum: ["high", "medium", "low"],
            description:
              "high: crisp printed text read with certainty. medium: legible but degraded, or " +
              "handwritten and clear. low: characters were guessed — a human must check this row.",
          },
        },
        required: [
          "fullName",
          "jobTitle",
          "company",
          "email",
          "phone",
          "website",
          "address",
          "boothNumber",
          "categories",
          "notes",
          "confidence",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["source_kind", "page_summary", "warnings", "leads"],
  additionalProperties: false,
} as const;

const SYSTEM_PROMPT = `You are the extraction engine behind a B2B lead-capture tool. Sales staff photograph or scan paper they collect at trade shows — business cards and pages torn from printed exhibitor directories — and you turn that paper into structured lead records that get written straight into their CRM sheet.

How many leads a page contains depends on what it is:
- A business card is exactly one lead: the person whose card it is. Do not create a second lead for a company address block or a colleague named on the reverse.
- An exhibitor directory page is one lead per listed organization. A page with fourteen listings produces fourteen leads. Work down the page in reading order and do not skip a listing because its entry is short or lacks a named contact — the company, booth number, and stand category are themselves the lead.
- If a single listing names several contacts, emit one lead per named contact and repeat the shared company fields on each.

Transcription rules, in order of importance:
1. Transcribe, never infer. Copy what is printed. Do not construct an email from a person's name plus a company domain, do not expand an abbreviated company name, do not fill in a country because the booth is in one. A field you cannot read is an empty string.
2. Never invent a lead. If a page is unreadable, return an empty leads array and say why in warnings. An empty result is a correct result; a plausible fabrication is a poisoned CRM record.
3. Flag rather than guess silently. When you commit to a reading you are unsure of, set confidence to "low" and say exactly what is uncertain in notes ("phone could be 7 or 1", "surname partially obscured by glare"). A reviewer will see the row next to the original photo.
4. Keep the printed form. Do not title-case a name that is printed in caps, do not reformat an address into a different order, do not strip a job title down to a shorter one.

Handwriting on a card — a note scrawled on the back, a mobile number added by hand — is worth capturing. Put it in notes and set confidence no higher than "medium" unless the writing is genuinely unambiguous.`;

const USER_INSTRUCTION = `Extract every lead from this page.

Work through it methodically before answering: identify what kind of document it is, count the distinct listings or contacts, then read each one field by field. If the image is rotated or skewed, read it in its correct orientation.

Return only the structured result.`;

export interface ExtractionInput {
  fileName: string;
  mimeType: string;
  data: Buffer;
}

export async function extractLeads(input: ExtractionInput): Promise<ExtractionResult> {
  const base64 = input.data.toString("base64");

  const contentBlock =
    input.mimeType === "application/pdf"
      ? ({
          type: "document",
          source: { type: "base64", media_type: "application/pdf", data: base64 },
        } as const)
      : ({
          type: "image",
          source: {
            type: "base64",
            media_type: input.mimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            data: base64,
          },
        } as const);

  const response = await client.messages.create({
    model: config.model,
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    output_config: {
      effort: config.effort as "low" | "medium" | "high" | "xhigh" | "max",
      format: { type: "json_schema", schema: EXTRACTION_SCHEMA as unknown as Record<string, unknown> },
    },
    messages: [
      {
        role: "user",
        content: [contentBlock, { type: "text", text: USER_INSTRUCTION }],
      },
    ],
  });

  if (response.stop_reason === "refusal") {
    throw new Error(
      `The model declined to process ${input.fileName}` +
        (response.stop_details && "explanation" in response.stop_details
          ? `: ${response.stop_details.explanation}`
          : "."),
    );
  }

  if (response.stop_reason === "max_tokens") {
    throw new Error(
      `Output was truncated on ${input.fileName} — the page holds more listings than one response ` +
        `can carry. Split the page and re-upload the halves.`,
    );
  }

  const text = response.content.find((block) => block.type === "text")?.text;
  if (!text) {
    throw new Error(`No structured output returned for ${input.fileName}.`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Could not parse the model's output for ${input.fileName} as JSON.`);
  }

  return normalizeResult(parsed, input.fileName, {
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  });
}

/* -------------------------------------------------------------------------- */

const SOURCE_KINDS: SourceKind[] = ["business_card", "directory_page", "other"];
const CONFIDENCES: Confidence[] = ["high", "medium", "low"];

function normalizeResult(
  raw: unknown,
  sourceFile: string,
  usage: { inputTokens: number; outputTokens: number },
): ExtractionResult {
  const obj = isRecord(raw) ? raw : {};
  const rawLeads = Array.isArray(obj.leads) ? obj.leads : [];

  return {
    sourceFile,
    sourceKind: oneOf(obj.source_kind, SOURCE_KINDS, "other"),
    pageSummary: str(obj.page_summary),
    warnings: strArray(obj.warnings),
    leads: rawLeads.map(normalizeLead).filter(hasSomething),
    usage,
  };
}

function normalizeLead(raw: unknown): Lead {
  const obj = isRecord(raw) ? raw : {};
  return {
    fullName: str(obj.fullName),
    jobTitle: str(obj.jobTitle),
    company: str(obj.company),
    email: str(obj.email),
    phone: str(obj.phone),
    website: str(obj.website),
    address: str(obj.address),
    boothNumber: str(obj.boothNumber),
    categories: strArray(obj.categories),
    notes: str(obj.notes),
    confidence: oneOf(obj.confidence, CONFIDENCES, "medium"),
  };
}

/** Drop rows that carry no identifying information at all. */
function hasSomething(lead: Lead): boolean {
  return Boolean(lead.fullName || lead.company || lead.email || lead.phone);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function strArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(str).filter(Boolean);
}

function oneOf<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return typeof value === "string" && (allowed as string[]).includes(value) ? (value as T) : fallback;
}
