import { describe, expect, it } from "vitest";
import { formatAuthError, readAuthErrorFromUrl, sanitizeRedirectPath } from "@/lib/auth";

describe("auth helpers", () => {
  it("allows only safe same-origin relative redirect paths", () => {
    expect(sanitizeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/history?page=2&type=chest")).toBe("/history?page=2&type=chest");
    expect(sanitizeRedirectPath("https://evil.example/phish")).toBe("/dashboard");
    expect(sanitizeRedirectPath("//evil.example")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/auth/callback")).toBe("/dashboard");
    expect(sanitizeRedirectPath(undefined)).toBe("/dashboard");
  });

  it("reads OAuth error descriptions from query and hash without throwing on %", () => {
    expect(
      readAuthErrorFromUrl(
        new URL(
          "http://localhost:3000/auth/callback?error=access_denied&error_description=User+cancelled+100%25",
        ),
      ),
    ).toBe("User cancelled 100%");
    expect(
      readAuthErrorFromUrl(new URL("http://localhost:3000/auth/callback#error=server_error")),
    ).toBe("Authentication failed (server_error).");
    expect(
      readAuthErrorFromUrl(new URL("http://localhost:3000/auth/callback?code=abc")),
    ).toBeNull();
  });

  it("maps disabled Google provider errors to an actionable message", () => {
    expect(formatAuthError(new Error("Unsupported provider: provider is not enabled"))).toMatch(
      /Google sign-in is not enabled in Supabase yet/i,
    );
  });
});
