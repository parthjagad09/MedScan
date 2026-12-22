import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Logo } from "@/components/mediscan/logo";
import { ErrorState } from "@/components/mediscan/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { formatAuthError, readAuthErrorFromUrl } from "@/lib/auth";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Set a new password — MediScan AI" },
      { name: "description", content: "Choose a new password for your MediScan AI account." },
      { property: "og:title", content: "Set a new password — MediScan AI" },
      {
        property: "og:description",
        content: "Choose a new password for your MediScan AI account.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  const navigate = useNavigate();
  const initPromiseRef = useRef<Promise<{ hasSession: boolean; error: string | null }> | null>(
    null,
  );
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [initializing, setInitializing] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if ((event === "PASSWORD_RECOVERY" || event === "SIGNED_IN") && session) {
        setHasSession(true);
        setError(null);
        setInitializing(false);
      }
    });

    if (!initPromiseRef.current) {
      initPromiseRef.current = (async () => {
        const url = new URL(window.location.href);
        const urlError = readAuthErrorFromUrl(url);
        if (urlError) {
          return { hasSession: false, error: urlError };
        }

        const code = url.searchParams.get("code");
        const { data: initialData } = await supabase.auth.getSession();
        let activeSession = initialData.session;

        if (!activeSession && code) {
          const { data: exchangeData, error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(code);
          if (exchangeError) {
            return { hasSession: false, error: formatAuthError(exchangeError) };
          }
          activeSession = exchangeData.session;
        }

        return { hasSession: Boolean(activeSession), error: null };
      })();
    }

    void initPromiseRef.current
      .then((result) => {
        if (!active) return;
        setHasSession(result.hasSession);
        if (result.error) setError(result.error);
        setInitializing(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setHasSession(false);
        setError(formatAuthError(err));
        setInitializing(false);
      });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    setError(null);
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setBusy(false);
      setHasSession(false);
      setError(
        "This reset link is invalid or has expired. Request a new one from the sign-in page.",
      );
      return;
    }
    const { error: e } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (e) {
      setError(formatAuthError(e));
      return;
    }
    await navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm">
        <Link to="/" className="mb-8 inline-block text-foreground">
          <Logo />
        </Link>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Set a new password</h1>
        {initializing ? (
          <div className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            Verifying reset link…
          </div>
        ) : !hasSession && error ? (
          <div className="mt-6 space-y-4">
            <ErrorState message={error} />
            <Button asChild className="h-10 w-full">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </div>
        ) : (
          <form onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
            <div>
              <Label htmlFor="new-password">New password</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5"
              />
            </div>
            <div>
              <Label htmlFor="confirm-password">Confirm new password</Label>
              <Input
                id="confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5"
              />
            </div>
            {error ? <ErrorState message={error} /> : null}
            <Button type="submit" disabled={busy} className="h-10 w-full">
              {busy ? <Loader2 className="animate-spin" /> : null}
              Update password
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
