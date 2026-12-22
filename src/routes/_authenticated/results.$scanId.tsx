import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { format } from "date-fns";
import { ArrowLeft, Download, FileSearch, Flame, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { ConfidenceRing } from "@/components/mediscan/confidence-ring";
import { ProbabilityChart } from "@/components/mediscan/probability-chart";
import { EmptyState, ErrorState, PageHeader, Panel, PredictionBadge } from "@/components/mediscan/ui";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { Detection } from "@/lib/api";
import { formatPercent, getModule } from "@/lib/modules";
import { buildReportPdf, downloadBlob, reportFileName } from "@/lib/report";
import { deleteScan, getScanDetail, loadReportData, SCANS_KEY, type Scan } from "@/lib/scans";

export const Route = createFileRoute("/_authenticated/results/$scanId")({
  head: () => ({
    meta: [
      { title: "Scan result — MediScan AI" },
      { name: "description", content: "Prediction, confidence, class probabilities and report for a scan." },
      { property: "og:title", content: "Scan result — MediScan AI" },
      { property: "og:description", content: "Prediction, confidence, class probabilities and report for a scan." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResultsPage,
});

function boxStyle(box: [number, number, number, number], scan: Scan) {
  const normalized = box.every((n) => n >= 0 && n <= 1);
  const w = normalized ? 1 : scan.imageWidth;
  const h = normalized ? 1 : scan.imageHeight;
  const [x1, y1, x2, y2] = box;
  return {
    left: `${(x1 / w) * 100}%`,
    top: `${(y1 / h) * 100}%`,
    width: `${((x2 - x1) / w) * 100}%`,
    height: `${((y2 - y1) / h) * 100}%`,
  };
}

function ResultsPage() {
  const { scanId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const detail = useQuery({
    queryKey: [...SCANS_KEY, "detail", scanId],
    queryFn: () => getScanDetail(scanId),
  });
  const scan = detail.data?.scan;

  const report = useQuery({
    queryKey: [...SCANS_KEY, "report", scanId],
    enabled: Boolean(scan),
    staleTime: Infinity,
    queryFn: async () => buildReportPdf(await loadReportData(scan as Scan)),
  });

  const remove = useMutation({
    mutationFn: deleteScan,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: SCANS_KEY });
      toast.success("Scan deleted");
      await navigate({ to: "/history" });
    },
    onError: () => toast.error("This scan could not be deleted. Try again."),
  });

  if (detail.isPending) {
    return (
      <div className="space-y-6">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-muted" />
        <div className="h-48 animate-pulse rounded-2xl bg-muted" />
        <div className="h-80 animate-pulse rounded-2xl bg-muted" />
      </div>
    );
  }
  if (detail.isError) {
    return <ErrorState message="This result could not be loaded." onRetry={() => void detail.refetch()} />;
  }
  if (!detail.data || !scan) {
    return (
      <Panel>
        <EmptyState
          icon={FileSearch}
          title="Result not found"
          description="This scan does not exist or was deleted."
          action={
            <Button asChild variant="outline">
              <Link to="/history">Go to patient history</Link>
            </Button>
          }
        />
      </Panel>
    );
  }

  const module = getModule(scan.module);
  const { imageUrl, gradcamUrl, gradcamHeatmapUrl } = detail.data;
  const boxes = scan.detections.filter(
    (d): d is Detection & { box: [number, number, number, number] } => Array.isArray(d.box),
  );

  return (
    <div>
      <Link to="/history" className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Patient history
      </Link>
      <PageHeader
        title="Diagnosis result"
        description={`${module.title} · ${format(new Date(scan.createdAt), "d MMM yyyy, HH:mm")}`}
        actions={
          <>
            <Button
              disabled={!report.data}
              onClick={() => {
                if (report.data) downloadBlob(report.data, reportFileName(scan));
              }}
              className="bg-brand text-brand-foreground hover:bg-brand/90"
            >
              {report.isPending ? <Loader2 className="animate-spin" /> : <Download />}
              {report.isPending ? "Preparing report…" : "Download report"}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" disabled={remove.isPending}>
                  <Trash2 /> Delete
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this scan?</AlertDialogTitle>
                  <AlertDialogDescription>
                    The image and its result are removed from patient history. This cannot be undone.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={() => remove.mutate(scan)}>Delete scan</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>
        }
      />
      {report.isError ? (
        <div className="mb-6">
          <ErrorState message="The report could not be prepared." onRetry={() => void report.refetch()} />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel title="Prediction">
          <div className="flex flex-col items-center gap-6 sm:flex-row lg:flex-col xl:flex-row">
            <ConfidenceRing value={scan.confidence} />
            <div className="min-w-0 text-center sm:text-left lg:text-center xl:text-left">
              <PredictionBadge prediction={scan.prediction} size="lg" />
              <p className="mt-3 break-words text-2xl font-bold tracking-tight text-foreground">{scan.prediction}</p>
              <dl className="mt-4 space-y-1.5 text-sm">
                <div className="flex justify-center gap-2 sm:justify-start lg:justify-center xl:justify-start">
                  <dt className="text-muted-foreground">Patient</dt>
                  <dd className="truncate font-medium text-foreground">{scan.patient || "Not provided"}</dd>
                </div>
                <div className="flex justify-center gap-2 sm:justify-start lg:justify-center xl:justify-start">
                  <dt className="text-muted-foreground">File</dt>
                  <dd className="truncate font-medium text-foreground">{scan.fileName}</dd>
                </div>
              </dl>
            </div>
          </div>
        </Panel>
        <Panel title="Class probabilities" description="As returned by the model">
          <ProbabilityChart probabilities={scan.probabilities} prediction={scan.prediction} />
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        <Panel title="Original image">
          <div className="flex justify-center rounded-xl bg-primary">
            {imageUrl ? (
              <div className="relative inline-block">
                <img src={imageUrl} alt={`Original ${module.imageLabel}`} className="max-h-[26rem] w-auto rounded-xl object-contain" />
                {boxes.map((d, i) => (
                  <div key={i} className="absolute border-2 border-warning" style={boxStyle(d.box, scan)}>
                    {d.label ? (
                      <span className="absolute -top-6 left-0 whitespace-nowrap rounded bg-warning px-1.5 py-0.5 text-xs font-semibold text-primary-foreground">
                        {d.label}
                        {d.confidence !== undefined ? ` ${formatPercent(d.confidence <= 1 ? d.confidence * 100 : d.confidence)}` : ""}
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="p-10 text-sm text-primary-foreground/70">The image could not be loaded.</p>
            )}
          </div>
        </Panel>
        <Panel title="Grad-CAM heatmap" description="Normalized activation intensity map">
          {gradcamHeatmapUrl ? (
            <div className="flex justify-center rounded-xl bg-primary">
              <img src={gradcamHeatmapUrl} alt="Grad-CAM heatmap" className="max-h-[26rem] w-auto rounded-xl object-contain" />
            </div>
          ) : (
            <EmptyState
              icon={Flame}
              title="Not available for this scan"
              description="The standalone heatmap was not stored for this scan."
            />
          )}
        </Panel>
        <Panel title="Grad-CAM overlay" description="Regions that influenced the prediction">
          {gradcamUrl ? (
            <div className="flex justify-center rounded-xl bg-primary">
              <img src={gradcamUrl} alt="Grad-CAM overlay" className="max-h-[26rem] w-auto rounded-xl object-contain" />
            </div>
          ) : (
            <EmptyState
              icon={Flame}
              title="Not available for this scan"
              description="The diagnosis server did not return a Grad-CAM image with this result."
            />
          )}
        </Panel>
      </div>

      {scan.detections.length ? (
        <Panel className="mt-6" title="Detection results" description="Regions reported by the model">
          <ul className="divide-y text-sm">
            {scan.detections.map((d, i) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2.5">
                <span className="font-medium text-foreground">{d.label ?? `Region ${i + 1}`}</span>
                <span className="text-muted-foreground">
                  {d.confidence !== undefined ? formatPercent(d.confidence <= 1 ? d.confidence * 100 : d.confidence) : "—"}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <p className="mt-6 text-xs text-muted-foreground">
        AI-generated result for decision support. It is not a medical diagnosis and must be reviewed by a qualified clinician.
      </p>
    </div>
  );
}
