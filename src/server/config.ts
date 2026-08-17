import "dotenv/config";

function optional(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  port: Number(optional("PORT", "3000")),

  /** Anthropic. The SDK reads ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL) itself. */
  anthropicApiKey: optional("ANTHROPIC_API_KEY"),
  model: optional("ANTHROPIC_MODEL", "claude-opus-5"),
  /** low | medium | high | xhigh | max — medium is a good speed/accuracy point for OCR-style extraction. */
  effort: optional("EXTRACTION_EFFORT", "medium"),

  /** Upload guards. Images are downscaled in the browser before they get here. */
  maxFiles: Number(optional("MAX_FILES_PER_REQUEST", "12")),
  maxFileBytes: Number(optional("MAX_FILE_BYTES", String(20 * 1024 * 1024))),
} as const;

export const SUPPORTED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "application/pdf",
]);

export function assertServerConfig(): void {
  if (!config.anthropicApiKey && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.warn(
      "[config] ANTHROPIC_API_KEY is not set. Extraction will fail unless an " +
        "`ant auth login` profile or ANTHROPIC_AUTH_TOKEN provides credentials.",
    );
  }
}
