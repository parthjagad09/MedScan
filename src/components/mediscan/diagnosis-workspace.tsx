import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ImageUp, Loader2, ScanLine, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { API_BASE_URL, ApiError, predictScan, type Prediction, type ScanModule } from "@/lib/api";
import { prepareImage } from "@/lib/image";
import { formatPercent, getModule } from "@/lib/modules";
import {
  completeScanWithDiagnosis,
  createPendingScan,
  SCANS_KEY,
  updateScanStatus,
} from "@/lib/scans";
import { cn } from "@/lib/utils";
import { ErrorState, PageHeader, Panel, PredictionBadge } from "./ui";

const MAX_BYTES = 10 * 1024 * 1024;

type Phase = "idle" | "uploading" | "analyzing" | "saving";
interface Failure {
  stage: "file" | "analyze" | "save";
  message: string;
}

export function DiagnosisWorkspace({ module: moduleId }: { module: ScanModule }) {
  const module = getModule(moduleId);
  const Icon = module.icon;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [patient, setPatient] = useState("");
  const [dragging, setDragging] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [result, setResult] = useState<Prediction | null>(null);
  const [activeScanId, setActiveScanId] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const busy = phase !== "idle";

  function selectFile(next: File | undefined) {
    if (!next) return;
    setResult(null);
    setActiveScanId(null);
    if (!next.type.startsWith("image/")) {
      setFailure({ stage: "file", message: "Choose an image file such as a PNG or JPEG." });
      return;
    }
    if (next.size > MAX_BYTES) {
      setFailure({
        stage: "file",
        message: "This image is larger than 10 MB. Choose a smaller one.",
      });
      return;
    }
    setFailure(null);
    setFile(next);
  }

  function clearFile() {
    setFile(null);
    setResult(null);
    setActiveScanId(null);
    setFailure(null);
    if (inputRef.current) inputRef.current.value = "";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (!busy) selectFile(event.dataTransfer.files[0]);
  }

  async function run(existing: Prediction | null) {
    if (!file) return;
    setFailure(null);
    let scanId = activeScanId;
    let prediction = existing;

    if (!scanId) {
      setPhase("uploading");
      try {
        const image = await prepareImage(file);
        const created = await createPendingScan({
          module: module.id,
          patient,
          fileName: file.name,
          image,
        });
        scanId = created.id;
        setActiveScanId(scanId);
      } catch (error) {
        setPhase("idle");
        setFailure({
          stage: "save",
          message:
            error instanceof Error
              ? error.message
              : "Could not upload the image to Supabase Storage.",
        });
        return;
      }
    }

    if (!prediction) {
      setPhase("analyzing");
      try {
        await updateScanStatus(scanId, "processing");
        prediction = await predictScan(module.id, file);
        setResult(prediction);
      } catch (error) {
        const message =
          error instanceof ApiError
            ? error.message
            : "Something went wrong while analyzing this image.";
        try {
          await updateScanStatus(scanId, "failed", message);
          await queryClient.invalidateQueries({ queryKey: SCANS_KEY });
        } catch {
          // Keep showing the primary inference error even if status update fails.
        }
        setPhase("idle");
        setFailure({ stage: "analyze", message });
        return;
      }
    }

    setPhase("saving");
    try {
      await completeScanWithDiagnosis(scanId, module.id, prediction);
      await queryClient.invalidateQueries({ queryKey: SCANS_KEY });
      await navigate({ to: "/results/$scanId", params: { scanId } });
    } catch {
      setPhase("idle");
      setFailure({
        stage: "save",
        message: "The analysis finished, but the result could not be saved to patient history.",
      });
    }
  }

  return (
    <div>
      <PageHeader title={module.title} description={module.description} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel>
          <div className="mb-5 max-w-sm">
            <Label htmlFor="patient">Patient name or ID (optional)</Label>
            <Input
              id="patient"
              value={patient}
              onChange={(e) => setPatient(e.target.value)}
              placeholder="e.g. Patient 1042"
              maxLength={120}
              disabled={busy}
              className="mt-1.5"
            />
          </div>

          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={`Upload ${module.imageLabel} image`}
            onChange={(e) => selectFile(e.target.files?.[0])}
          />

          {previewUrl && file ? (
            <div>
              <div className="relative overflow-hidden rounded-xl bg-primary">
                <img
                  src={previewUrl}
                  alt={`Preview of ${file.name}`}
                  className="mx-auto max-h-[28rem] w-auto object-contain"
                />
                {phase === "analyzing" ? (
                  <div className="absolute inset-0 bg-primary/40">
                    <div className="scanline absolute inset-x-0 h-0.5 bg-brand shadow-[0_0_18px_4px_var(--brand)]" />
                  </div>
                ) : null}
                {!busy ? (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="secondary"
                    className="absolute right-3 top-3"
                    onClick={clearFile}
                    aria-label="Remove image"
                  >
                    <X />
                  </Button>
                ) : null}
              </div>
              <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">{file.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {(file.size / 1024 / 1024).toFixed(2)} MB
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => inputRef.current?.click()}
                  >
                    Replace
                  </Button>
                  <Button
                    type="button"
                    disabled={busy}
                    onClick={() => void run(null)}
                    className="bg-brand text-brand-foreground hover:bg-brand/90"
                  >
                    {busy ? <Loader2 className="animate-spin" /> : <ScanLine />}
                    {phase === "uploading"
                      ? "Uploading…"
                      : phase === "analyzing"
                        ? "Analyzing…"
                        : phase === "saving"
                          ? "Saving…"
                          : "Analyze"}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  inputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-16 text-center transition-colors focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring",
                dragging ? "border-brand bg-brand-soft" : "border-input bg-muted/40 hover:bg-muted",
              )}
            >
              <span className="flex size-14 items-center justify-center rounded-2xl bg-brand-soft text-brand">
                <ImageUp className="size-7" />
              </span>
              <p className="mt-4 font-semibold text-foreground">
                Drop a {module.imageLabel} image here, or click to browse
              </p>
              <p className="mt-1 text-sm text-muted-foreground">PNG or JPEG, up to 10 MB</p>
            </div>
          )}

          <div className="mt-5 space-y-3" aria-live="polite">
            {phase === "uploading" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Uploading image to private Supabase Storage…
              </p>
            ) : phase === "analyzing" ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Sending the image to the diagnosis server and waiting for its result…
              </p>
            ) : null}
            {failure?.stage === "save" && result ? (
              <div className="rounded-xl border bg-muted/40 p-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Result from the diagnosis server
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <PredictionBadge prediction={result.prediction} size="lg" />
                  <span className="text-sm font-semibold text-foreground">
                    {formatPercent(result.confidence)} confidence
                  </span>
                </div>
              </div>
            ) : null}
            {failure ? (
              <ErrorState
                message={failure.message}
                {...(failure.stage === "analyze"
                  ? { onRetry: () => void run(null) }
                  : failure.stage === "save"
                    ? { onRetry: () => void run(result) }
                    : {})}
              />
            ) : null}
          </div>
        </Panel>

        <div className="space-y-6">
          <div className="rounded-2xl bg-navy-gradient p-6 text-primary-foreground shadow-card">
            <span className="flex size-11 items-center justify-center rounded-xl bg-primary-foreground/10">
              <Icon className="size-6" />
            </span>
            <p className="mt-4 text-lg font-semibold">{module.shortTitle} model</p>
            <p className="mt-1 text-sm text-primary-foreground/70">{module.detects}</p>
            <ol className="mt-5 space-y-3 text-sm text-primary-foreground/85">
              <li>1. Upload the image and check the preview.</li>
              <li>2. Click Analyze to send it to the model.</li>
              <li>3. Review the prediction, confidence and probabilities.</li>
            </ol>
          </div>
          <Panel>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-brand" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-foreground">Real model results only</p>
                <p className="mt-1 text-muted-foreground">
                  Every result shown comes directly from the diagnosis server at
                </p>
                <p className="mt-1 break-all font-mono text-xs text-foreground">{API_BASE_URL}</p>
                <p className="mt-3 text-xs text-muted-foreground">
                  For decision support only — results must be reviewed by a qualified clinician.
                </p>
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
