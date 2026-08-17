import "dotenv/config";

function optional(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  isProduction: optional("NODE_ENV") === "production",
  port: Number(optional("PORT", "3000")),

  /** Anthropic. The SDK reads ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL) itself. */
  anthropicApiKey: optional("ANTHROPIC_API_KEY"),
  model: optional("ANTHROPIC_MODEL", "claude-opus-5"),
  /** low | medium | high | xhigh | max — medium is a good speed/accuracy point for OCR-style extraction. */
  effort: optional("EXTRACTION_EFFORT", "medium"),

  /** Fixed accounts as `user:saltHex:hashHex`, comma or newline separated. */
  authUsers: optional("AUTH_USERS"),
  sessionTtlHours: Number(optional("SESSION_TTL_HOURS", "12")),
  sessionIdleHours: Number(optional("SESSION_IDLE_HOURS", "2")),
  maxLoginFailures: Number(optional("MAX_LOGIN_FAILURES", "5")),
  /** Set when running behind a platform proxy (Render, Fly) so req.ip is the real client. */
  trustProxy: optional("TRUST_PROXY") === "1",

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

/**
 * Fails closed. A misconfigured deployment must not come up unauthenticated —
 * a public URL with no login is an open invitation to spend the API key.
 */
export function assertServerConfig(userCount: number): void {
  if (userCount === 0) {
    console.error(
      "\n[config] Refusing to start: no accounts are configured.\n" +
        "  Run `npm run add-user` and put the line it prints into AUTH_USERS in .env\n",
    );
    process.exit(1);
  }

  if (!config.anthropicApiKey && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.warn(
      "[config] ANTHROPIC_API_KEY is not set. Extraction will fail unless an " +
        "`ant auth login` profile or ANTHROPIC_AUTH_TOKEN provides credentials.",
    );
  }

  if (config.isProduction && !config.trustProxy) {
    console.warn(
      "[config] NODE_ENV=production without TRUST_PROXY=1. Behind a platform proxy every " +
        "request looks like it comes from one address, so per-IP login throttling will not work.",
    );
  }
}
