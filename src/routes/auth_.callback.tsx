import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/mediscan/logo";
import { ErrorState } from "@/components/mediscan/ui";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { formatAuthError, readAuthErrorFromUrl, sanitizeRedirectPath } from "@/lib/auth";

export const Route = createFileRoute("/auth_/callback")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Signing in — MediScan AI" },
      { name: "description", content: "Completing your MediScan AI sign-in." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthCallbackPage,
});

type CallbackResult = { status: "success"; target: string } | { status: "error"; message: string };

const CALLBACK_TIMEOUT_MS = 15_000;

function waitForAuthEvent(timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let shouldUnsubscribe = false;

    const finish = (ok: boolean, subscription?: { unsubscribe: () => void }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      if (subscription) subscription.unsubscribe();
      else shouldUnsubscribe = true;
      resolve(ok);
    };

    const timer = window.setTimeout(() => finish(false), timeoutMs);
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (
        session &&
        (event === "SIGNED_IN" || event === "PASSWORD_RECOVERY" || event === "INITIAL_SESSION")
      ) {
        finish(true, data.subscription);
      }
    });
    if (shouldUnsubscribe) {
      data.subscription.unsubscribe();
    }
  });
}

async function completeAuthCallback(): Promise<CallbackResult> {
  const url = new URL(window.location.href);
  const urlError = readAuthErrorFromUrl(url);
  if (urlError) {
    return { status: "error", message: urlError };
  }

  const hashParams = new URLSearchParams(url.hash.startsWith("#") ? url.hash.slice(1) : url.hash);
  const flowType = url.searchParams.get("type") ?? hashParams.get("type");
  const target =
    flowType === "recovery"
      ? "/reset-password"
      : sanitizeRedirectPath(url.searchParams.get("next"), "/dashboard");

  const code = url.searchParams.get("code");
  const hasHashTokens = hashParams.has("access_token") || hashParams.has("refresh_token");

  // Wait for Supabase client initialization (handles implicit #access_token=... and PKCE auto-exchange).
  const { data: initialSessionData, error: initialSessionError } = await supabase.auth.getSession();
  let activeSession = initialSessionData.session;

  // Explicitly exchange the PKCE authorization code when present and not already exchanged.
  if (!activeSession && code) {
    const { data: exchangeData, error: exchangeError } =
      await supabase.auth.exchangeCodeForSession(code);
    if (exchangeError) {
      return { status: "error", message: formatAuthError(exchangeError) };
    }
    activeSession = exchangeData.session;
  }

  // If implicit hash tokens were present but not yet persisted, wait briefly for Supabase's listener.
  if (!activeSession && hasHashTokens) {
    const gotSession = await waitForAuthEvent(8_000);
    if (gotSession) {
      const { data: refreshed } = await supabase.auth.getSession();
      activeSession = refreshed.session;
    }
  }

  if (!activeSession) {
    if (initialSessionError) {
      return { status: "error", message: formatAuthError(initialSessionError) };
    }
    return {
      status: "error",
      message:
        code || hasHashTokens
          ? "Sign-in timed out before a session was established. Please try again."
          : "No active session or authorization code was found in the callback URL. Please try signing in again.",
    };
  }

  // Confirm the session corresponds to a valid authenticated user before entering the app.
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return {
      status: "error",
      message: formatAuthError(
        userError ?? new Error("Your sign-in session could not be verified. Please try again."),
      ),
    };
  }

  // Remove stale hash/code fragments from the address bar before redirecting.
  if (url.hash || url.searchParams.has("code")) {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.hash = "";
    cleanUrl.searchParams.delete("code");
    window.history.replaceState(window.history.state, "", cleanUrl.pathname + cleanUrl.search);
  }

  return { status: "success", target };
}

function runCallbackWithTimeout(): Promise<CallbackResult> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        status: "error",
        message: "Sign-in took too long to verify your session. Please try again.",
      });
    }, CALLBACK_TIMEOUT_MS);

    void completeAuthCallback()
      .then((result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(result);
      })
      .catch((err: unknown) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ status: "error", message: formatAuthError(err) });
      });
  });
}

function AuthCallbackPage() {
  const navigate = useNavigate();
  // Share a single in-flight promise across React StrictMode double-mounts so
  // single-use PKCE codes are never exchanged twice and results are never dropped.
  const callbackPromiseRef = useRef<Promise<CallbackResult> | null>(null);
  const navigatedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    if (!callbackPromiseRef.current) {
      callbackPromiseRef.current = runCallbackWithTimeout();
    }

    void callbackPromiseRef.current.then((result) => {
      if (!active) return;
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      if (navigatedRef.current) return;
      navigatedRef.current = true;
      if (result.target === "/dashboard") {
        void navigate({ to: "/dashboard", replace: true });
      } else if (result.target === "/reset-password") {
        void navigate({ to: "/reset-password", replace: true });
      } else {
        void navigate({ href: result.target, replace: true });
      }
    });

    return () => {
      active = false;
    };
  }, [navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm text-center">
        <Link to="/" className="mb-8 inline-block text-foreground">
          <Logo />
        </Link>
        {error ? (
          <div className="space-y-4 text-left">
            <h1 className="text-center text-2xl font-bold tracking-tight text-foreground">
              Sign-in could not complete
            </h1>
            <ErrorState message={error} />
            <Button asChild className="h-10 w-full">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-3" role="status" aria-live="polite">
            <Loader2 className="mx-auto size-7 animate-spin text-brand" />
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Completing sign-in…
            </h1>
            <p className="text-sm text-muted-foreground">
              Verifying your session with Supabase and redirecting you to MediScan AI.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
