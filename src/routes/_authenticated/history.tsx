import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, FolderSearch, Search } from "lucide-react";
import { useState } from "react";
import { EmptyState, ErrorState, PageHeader, Panel, PredictionBadge } from "@/components/mediscan/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ScanModule } from "@/lib/api";
import { formatPercent, getModule, MODULES } from "@/lib/modules";
import { HISTORY_PAGE_SIZE, listScans, SCANS_KEY } from "@/lib/scans";

interface HistorySearch {
  q?: string;
  type?: ScanModule;
  page?: number;
}

export const Route = createFileRoute("/_authenticated/history")({
  validateSearch: (s: Record<string, unknown>): HistorySearch => {
    const out: HistorySearch = {};
    const q = s["q"];
    if (typeof q === "string" && q.trim()) out.q = q;
    const type = s["type"];
    if (type === "chest" || type === "brain" || type === "bone") out.type = type;
    const page = Number(s["page"]);
    if (Number.isInteger(page) && page > 1) out.page = page;
    return out;
  },
  head: () => ({
    meta: [
      { title: "Patient History — MediScan AI" },
      { name: "description", content: "Search and filter previous scans and their diagnosis results." },
      { property: "og:title", content: "Patient History — MediScan AI" },
      { property: "og:description", content: "Search and filter previous scans and their diagnosis results." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: HistoryPage,
});

function HistoryPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [text, setText] = useState(search.q ?? "");
  const page = search.page ?? 1;

  function update(next: HistorySearch) {
    const clean: HistorySearch = {};
    if (next.q) clean.q = next.q;
    if (next.type) clean.type = next.type;
    if (next.page && next.page > 1) clean.page = next.page;
    void navigate({ search: clean, replace: true });
  }

  const params = {
    page,
    ...(search.q ? { search: search.q } : {}),
    ...(search.type ? { module: search.type } : {}),
  };
  const scans = useQuery({
    queryKey: [...SCANS_KEY, "list", params],
    queryFn: () => listScans(params),
    placeholderData: keepPreviousData,
  });

  const total = scans.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE));
  const filtered = Boolean(search.q || search.type);

  return (
    <div>
      <PageHeader title="Patient History" description="Previous scans and their diagnosis results." />
      <Panel>
        <div className="mb-5 flex flex-col gap-3 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                update({ ...(search.type ? { type: search.type } : {}), q: e.target.value.trim() });
              }}
              placeholder="Search by patient, file name or result"
              aria-label="Search scans"
              className="pl-9"
            />
          </div>
          <Select
            value={search.type ?? "all"}
            onValueChange={(value) =>
              update({
                ...(search.q ? { q: search.q } : {}),
                ...(value === "chest" || value === "brain" || value === "bone" ? { type: value } : {}),
              })
            }
          >
            <SelectTrigger className="sm:w-52" aria-label="Filter by scan type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All scan types</SelectItem>
              {MODULES.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.shortTitle}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {scans.isPending ? (
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : scans.isError ? (
          <ErrorState message="Patient history could not be loaded." onRetry={() => void scans.refetch()} />
        ) : scans.data.items.length === 0 ? (
          <EmptyState
            icon={FolderSearch}
            title={filtered ? "No scans match your search" : "No scans yet"}
            description={
              filtered
                ? "Try a different search term or scan type."
                : "Scans you analyze appear here with their results."
            }
            action={
              filtered ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setText("");
                    update({});
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button asChild>
                  <Link to="/chest">Start a diagnosis</Link>
                </Button>
              )
            }
          />
        ) : (
          <>
            <ul className="divide-y">
              {scans.data.items.map((scan) => (
                <li key={scan.id}>
                  <Link
                    to="/results/$scanId"
                    params={{ scanId: scan.id }}
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-muted sm:gap-4"
                  >
                    {scan.thumbUrl ? (
                      <img src={scan.thumbUrl} alt="" loading="lazy" className="size-12 rounded-lg bg-primary object-cover" />
                    ) : (
                      <span className="size-12 rounded-lg bg-muted" />
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {scan.patient || "Unnamed patient"}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {getModule(scan.module).shortTitle} · {scan.fileName}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(scan.createdAt), "d MMM yyyy, HH:mm")}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <PredictionBadge prediction={scan.prediction} />
                      <span className="text-xs text-muted-foreground">
                        {formatPercent(scan.confidence)} confidence
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {total} {total === 1 ? "scan" : "scans"} · page {page} of {pages}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => update({ ...search, page: page - 1 })}
                >
                  <ChevronLeft /> Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => update({ ...search, page: page + 1 })}
                >
                  Next <ChevronRight />
                </Button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
