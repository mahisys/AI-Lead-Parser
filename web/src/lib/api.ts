import type { ExtractResponse } from "@shared/lead";

/** Thrown when the server says the session is gone, so the UI can show the login screen. */
export class UnauthorizedError extends Error {}

async function jsonOrThrow<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;

    if (response.status === 401) throw new UnauthorizedError(message);
    throw new Error(message);
  }
  return payload as T;
}

export async function login(username: string, password: string): Promise<{ username: string }> {
  return jsonOrThrow<{ username: string }>(
    await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }),
  );
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}

/** Resolves to the signed-in username, or null when there is no live session. */
export async function currentUser(): Promise<string | null> {
  const response = await fetch("/api/auth/me");
  if (response.status === 401) return null;
  const payload = await jsonOrThrow<{ username: string }>(response);
  return payload.username;
}

export async function extract(files: File[]): Promise<ExtractResponse> {
  const form = new FormData();
  for (const file of files) form.append("files", file, file.name);
  return jsonOrThrow<ExtractResponse>(await fetch("/api/extract", { method: "POST", body: form }));
}
