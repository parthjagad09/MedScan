import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { format, parseISO } from "date-fns";
import { Activity, ArrowRight, CalendarDays, Gauge, Layers, ScanSearch } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { EmptyState, ErrorState, PageHeader, Panel, PredictionBadge, StatCard } from "@/components/mediscan/ui";
import { formatPercent, getModule, MODULES } from "@/lib/modules";
import { getScanStats, listScans, SCANS_KEY } from "@/lib/scans";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — MediScan AI" },
      { name: "description", content: "Overview of your diagnosis activity, scan categories and recent scans." },
      { property: "og:title", content: "Dashboard — MediScan AI" },
      { property: "og:description", content: "Overview of your diagnosis activity, scan categories and recent scans." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Dashboard,
});

const tooltipStyle = {
  background: "var(--card)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  fontSize: 13,
  color: "var(--foreground)",
};

function Dashboard() {
  const stats = useQuery({ queryKey: [...SCANS_KEY, "stats"], queryFn: getScanStats });
  const recent = useQuery({
    queryKey: [...SCANS_KEY, "recent"],
    queryFn: () => listScans({ pageSize: 5 }),
  });

  const data = stats.data;
  const loading = stats.isPending;
  const hasScans = (data?.total ?? 0) > 0;
  const topModule = data
    ? MODULES.reduce((best, m) => (data.byModule[m.id] > data.byModule[best.id] ? m : best))
    : null;
  const categories = MODULES.map((m) => ({
    name: m.shortTitle,
    value: data?.byModule[m.id] ?? 0,
    color: m.chartColor,
  }));
  const daily = (data?.daily ?? []).map((d) => ({
    label: format(parseISO(d.day), "EEE d"),
    Scans: d.count,
  }));

  return (
    <div>
      <PageHeader title="Dashboard" description="Overview of your diagnosis activity." />

      {stats.isError ? (
        <div className="mb-6">
          <ErrorState
            message="Your scan statistics could not be loaded."
            onRetry={() => void stats.refetch()}
          />
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total scans" value={String(data?.total ?? 0)} icon={Activity} loading={loading} hint="All time" />
        <StatCard label="Last 7 days" value={String(data?.last7 ?? 0)} icon={CalendarDays} loading={loading} hint="Scans analyzed this week" />
        <StatCard
          label="Average confidence"
          value={data?.avgConfidence != null ? formatPercent(data.avgConfidence) : "—"}
          icon={Gauge}
          loading={loading}
          hint="Across all model results"
        />
        <StatCard
          label="Most used module"
          value={hasScans && topModule ? topModule.shortTitle : "—"}
          icon={Layers}
          loading={loading}
          hint={hasScans && topModule && data ? `${data.byModule[topModule.id]} scans` : "No scans yet"}
        />
      </div>

      <h2 className="mb-3 mt-8 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        Start a diagnosis
      </h2>
      <div className="grid gap-4 md:grid-cols-3">
        {MODULES.map((module) => (
          <Link
            key={module.id}
            to={module.path}
            className="group rounded-2xl bg-navy-gradient p-5 text-primary-foreground shadow-card transition-transform hover:-translate-y-0.5 focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring"
          >
            <div className="flex items-center justify-between">
              <span className="flex size-11 items-center justify-center rounded-xl bg-primary-foreground/10">
                <module.icon className="size-6" />
              </span>
              <ArrowRight className="size-5 text-primary-foreground/60 transition-transform group-hover:translate-x-1" />
            </div>
            <p className="mt-4 text-lg font-semibold">{module.title}</p>
            <p className="mt-1 text-sm text-primary-foreground/70">{module.description}</p>
          </Link>
        ))}
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="Scan activity" description="Scans analyzed per day, last 7 days">
          {loading ? (
            <div className="h-64 animate-pulse rounded-xl bg-muted" />
          ) : hasScans ? (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={daily} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} />
                  <Tooltip cursor={{ fill: "var(--muted)" }} contentStyle={tooltipStyle} />
                  <Bar dataKey="Scans" fill="var(--chart-1)" radius={[8, 8, 0, 0]} maxBarSize={44} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <EmptyState icon={ScanSearch} title="No activity yet" description="Your daily scan activity appears here after your first analysis." />
          )}
        </Panel>

        <Panel title="Scan categories" description="Share of scans by diagnosis module">
          {loading ? (
            <div className="h-64 animate-pulse rounded-xl bg-muted" />
          ) : hasScans ? (
            <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
              <div className="size-48 shrink-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={categories} dataKey="value" nameKey="name" innerRadius={56} outerRadius={84} paddingAngle={3} stroke="none">
                      {categories.map((c) => (
                        <Cell key={c.name} fill={c.color} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <ul className="w-full space-y-3">
                {categories.map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: c.color }} />
                      <span className="truncate text-foreground">{c.name}</span>
                    </span>
                    <span className="font-semibold text-foreground">{c.value}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <EmptyState icon={Layers} title="No categories yet" description="The split between chest, brain and bone scans appears here." />
          )}
        </Panel>
      </div>

      <Panel
        className="mt-6"
        title="Recent scans"
        action={
          <Link to="/history" className="shrink-0 text-sm font-medium text-brand hover:underline">
            View all
          </Link>
        }
      >
        {recent.isPending ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : recent.isError ? (
          <ErrorState message="Recent scans could not be loaded." onRetry={() => void recent.refetch()} />
        ) : recent.data.items.length === 0 ? (
          <EmptyState icon={ScanSearch} title="No scans yet" description="Run your first analysis from one of the diagnosis modules above." />
        ) : (
          <ul className="divide-y">
            {recent.data.items.map((scan) => (
              <li key={scan.id}>
                <Link
                  to="/results/$scanId"
                  params={{ scanId: scan.id }}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-muted"
                >
                  {scan.thumbUrl ? (
                    <img src={scan.thumbUrl} alt="" className="size-11 rounded-lg bg-primary object-cover" />
                  ) : (
                    <span className="size-11 rounded-lg bg-muted" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {scan.patient || scan.fileName}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {getModule(scan.module).shortTitle} · {format(new Date(scan.createdAt), "d MMM yyyy, HH:mm")}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <PredictionBadge prediction={scan.prediction} />
                    <span className="text-xs text-muted-foreground">{formatPercent(scan.confidence)}</span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
