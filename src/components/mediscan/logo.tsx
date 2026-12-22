import { cn } from "@/lib/utils";

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-foreground">
        <svg viewBox="0 0 64 64" className="size-6" aria-hidden="true">
          <path
            d="M12 34h10l5-14 9 26 6-18 3 6h7"
            fill="none"
            stroke="currentColor"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
      <span className="text-lg font-bold tracking-tight">
        MediScan <span className="text-brand">AI</span>
      </span>
    </span>
  );
}
