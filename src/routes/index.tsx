import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Logo } from "@/components/mediscan/logo";
import { MODULES } from "@/lib/modules";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "MediScan AI — AI medical image diagnosis" },
      { name: "description", content: "Analyze chest X-rays, brain MRIs and bone X-rays with AI models and keep every result in one secure place." },
      { property: "og:title", content: "MediScan AI — AI medical image diagnosis" },
      { property: "og:description", content: "Analyze chest X-rays, brain MRIs and bone X-rays with AI models and keep every result in one secure place." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <div className="min-h-screen bg-navy-gradient text-primary-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo />
        <Link to="/auth" className="rounded-lg px-4 py-2 text-sm font-medium hover:bg-primary-foreground/10">
          Sign in
        </Link>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-20 pt-12 sm:pt-20">
        <p className="text-sm font-semibold uppercase tracking-widest text-brand">Medical imaging, assisted by AI</p>
        <h1 className="mt-4 max-w-3xl text-4xl font-extrabold tracking-tight sm:text-6xl">
          Faster reads for chest, brain and bone scans.
        </h1>
        <p className="mt-5 max-w-xl text-lg text-primary-foreground/70">
          Upload an image, get the model's prediction with confidence and class probabilities, and keep every result in patient history.
        </p>
        <Link
          to="/dashboard"
          className="mt-8 inline-flex items-center gap-2 rounded-xl bg-brand px-6 py-3 font-semibold text-brand-foreground transition-colors hover:bg-brand/90"
        >
          Open dashboard <ArrowRight className="size-5" />
        </Link>
        <div className="mt-16 grid gap-4 md:grid-cols-3">
          {MODULES.map((module) => (
            <div key={module.id} className="rounded-2xl border border-primary-foreground/10 bg-primary-foreground/5 p-6">
              <module.icon className="size-7 text-brand" />
              <h2 className="mt-4 text-lg font-semibold">{module.title}</h2>
              <p className="mt-1 text-sm text-primary-foreground/70">{module.description}</p>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
