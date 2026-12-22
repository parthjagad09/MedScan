/** Shared authentication helpers for client routing and redirect safety. */

/**
 * Accepts only same-origin relative paths (e.g. "/dashboard" or "/history?page=2").
 * Rejects protocol-relative URLs, external origins, and auth callback loops.
 */
export function sanitizeRedirectPath(raw: unknown, fallback = "/dashboard"): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  if (value.startsWith("/auth")) return fallback;
  return value;
}

/** Extracts an OAuth/auth error message from query string or URL hash fragment. */
export function readAuthErrorFromUrl(url: URL): string | null {
  const hashParams = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
  const description =
    url.searchParams.get("error_description") ?? hashParams.get("error_description");
  const code = url.searchParams.get("error") ?? hashParams.get("error");
  if (description) return description;
  if (code) return `Authentication failed (${code}).`;
  return null;
}

/** Maps common Supabase Auth error messages to clear, actionable user-facing copy. */
export function formatAuthError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String((error as { message: unknown }).message)
        : "Something went wrong. Try again.";

  if (/provider is not enabled|unsupported provider/i.test(raw)) {
    return "Google sign-in is not enabled in Supabase yet. Enable the Google provider under Authentication → Sign In / Providers in your Supabase Dashboard.";
  }
  if (/invalid login credentials/i.test(raw)) {
    return "Incorrect email or password. Please check your credentials and try again.";
  }
  if (/email not confirmed/i.test(raw)) {
    return "Please confirm your email address using the link we sent before signing in.";
  }
  return raw;
}
