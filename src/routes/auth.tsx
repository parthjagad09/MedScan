import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2, MailCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Logo } from "@/components/mediscan/logo";
import { ErrorState } from "@/components/mediscan/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { formatAuthError, sanitizeRedirectPath } from "@/lib/auth";

interface AuthSearch {
  redirect?: string;
}

export const Route = createFileRoute("/auth")({
  validateSearch: (search: Record<string, unknown>): AuthSearch => {
    const out: AuthSearch = {};
    if (typeof search["redirect"] === "string") {
      out.redirect = sanitizeRedirectPath(search["redirect"], "/dashboard");
    }
    return out;
  },
  head: () => ({
    meta: [
      { title: "Sign in — MediScan AI" },
      {
        name: "description",
        content: "Sign in to MediScan AI to analyze scans and view patient history.",
      },
      { property: "og:title", content: "Sign in — MediScan AI" },
      {
        property: "og:description",
        content: "Sign in to MediScan AI to analyze scans and view patient history.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

type Mode = "signin" | "signup" | "forgot";

function AuthPage() {
  const navigate = useNavigate();
  const search = Route.useSearch();
  const redirectTarget = sanitizeRedirectPath(search.redirect, "/dashboard");
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void supabase.auth.getUser().then(({ data, error: userError }) => {
      if (!active || userError || !data.user) return;
      if (redirectTarget === "/dashboard") {
        void navigate({ to: "/dashboard", replace: true });
      } else {
        void navigate({ href: redirectTarget, replace: true });
      }
    });
    return () => {
      active = false;
    };
  }, [navigate, redirectTarget]);

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "signin") {
        const { error: e } = await supabase.auth.signInWithPassword({ email, password });
        if (e) throw e;
        await navigate({ href: redirectTarget, replace: true });
      } else if (mode === "signup") {
        const callbackUrl = `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTarget)}`;
        const { data, error: e } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: callbackUrl },
        });
        if (e) throw e;
        if (data.session) await navigate({ href: redirectTarget, replace: true });
        else
          setNotice(
            "Check your email and open the confirmation link to finish creating your account.",
          );
      } else {
        const { error: e } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (e) throw e;
        setNotice("If an account exists for that email, a password reset link is on its way.");
      }
    } catch (e) {
      setError(formatAuthError(e));
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setOauthBusy(true);
    setError(null);
    setNotice(null);
    try {
      const callbackUrl = `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTarget)}`;
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: callbackUrl,
          queryParams: {
            prompt: "select_account",
          },
        },
      });
      if (oauthError) throw oauthError;
    } catch (e) {
      setError(formatAuthError(e));
      setOauthBusy(false);
    }
  }

  const title =
    mode === "signin"
      ? "Welcome back"
      : mode === "signup"
        ? "Create your account"
        : "Reset your password";

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-navy-gradient p-12 text-primary-foreground lg:flex">
        <Link to="/">
          <Logo />
        </Link>
        <div>
          <h2 className="max-w-md text-4xl font-extrabold tracking-tight">
            AI-assisted reads for chest, brain and bone imaging.
          </h2>
          <p className="mt-4 max-w-md text-primary-foreground/70">
            Every scan and result is kept in your secure patient history.
          </p>
        </div>
        <p className="text-xs text-primary-foreground/50">For decision support only.</p>
      </div>

      <div className="flex items-center justify-center bg-background px-6 py-12">
        <div className="w-full max-w-sm">
          <Link to="/" className="mb-8 inline-block text-foreground lg:hidden">
            <Logo />
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {mode === "forgot"
              ? "Enter your email and we'll send you a reset link."
              : "Sign in to analyze scans and view patient history."}
          </p>

          {mode !== "forgot" ? (
            <>
              <div className="mt-6 space-y-3">
                <Button
                  type="button"
                  variant="outline"
                  disabled={oauthBusy || busy}
                  onClick={() => void signInWithGoogle()}
                  className="h-10 w-full gap-2.5 border-[#747775] bg-[#FFFFFF] px-3 text-sm font-medium text-[#1F1F1F] hover:bg-[#F2F2F2] hover:text-[#1F1F1F]"
                >
                  {oauthBusy ? (
                    <Loader2 className="size-[18px] animate-spin" />
                  ) : (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                      className="size-[18px]"
                    >
                      <path
                        fill="#4285F4"
                        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                      />
                    </svg>
                  )}
                  Continue with Google
                </Button>
              </div>
              <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" /> or with email{" "}
                <span className="h-px flex-1 bg-border" />
              </div>
            </>
          ) : (
            <div className="mt-6" />
          )}

          <form onSubmit={(e) => void onSubmit(e)} className="space-y-4">
            <div>
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5"
              />
            </div>
            {mode !== "forgot" ? (
              <div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Password</Label>
                  {mode === "signin" ? (
                    <button
                      type="button"
                      onClick={() => switchMode("forgot")}
                      className="text-xs font-medium text-brand hover:underline"
                    >
                      Forgot password?
                    </button>
                  ) : null}
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5"
                />
              </div>
            ) : null}

            {error ? <ErrorState message={error} /> : null}
            {notice ? (
              <div
                role="status"
                className="flex items-start gap-3 rounded-xl bg-success-soft p-4 text-sm text-foreground"
              >
                <MailCheck className="mt-0.5 size-5 shrink-0 text-success" />
                {notice}
              </div>
            ) : null}

            <Button type="submit" disabled={busy || oauthBusy} className="h-10 w-full">
              {busy ? <Loader2 className="animate-spin" /> : null}
              {mode === "signin"
                ? "Sign in"
                : mode === "signup"
                  ? "Create account"
                  : "Send reset link"}
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-muted-foreground">
            {mode === "signin" ? (
              <>
                New to MediScan AI?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="font-semibold text-brand hover:underline"
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="font-semibold text-brand hover:underline"
                >
                  Sign in
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
