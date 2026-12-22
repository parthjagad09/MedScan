/** Scan history, stored per signed-in user in Supabase (table `scans`, private bucket `scans`). */
import { supabase } from "@/integrations/supabase/client";
import type { Json, Tables } from "@/integrations/supabase/types";
import type { Detection, Prediction, ScanModule } from "./api";
import { blobToDataUrl, type PreparedImage } from "./image";
import type { ReportData } from "./report";

const BUCKET = "scans";
const SIGNED_URL_SECONDS = 3600;
export const HISTORY_PAGE_SIZE = 10;
export const SCANS_KEY = ["scans"] as const;

export type ScanStatus = "pending" | "processing" | "completed" | "failed";

export interface Scan {
  id: string;
  module: ScanModule;
  patient: string;
  fileName: string;
  createdAt: string;
  prediction: string;
  confidence: number;
  probabilities: Record<string, number>;
  detections: Detection[];
  imagePath: string;
  imageWidth: number;
  imageHeight: number;
  gradcamPath: string | null;
  gradcamUrl: string | null;
  status: ScanStatus;
  modelVersion: string | null;
  notes: string | null;
}

export interface ScanListItem extends Scan {
  thumbUrl: string | null;
}

export interface ScanDetail {
  scan: Scan;
  imageUrl: string | null;
  gradcamUrl: string | null;
  gradcamHeatmapUrl: string | null;
}

export interface ScanStats {
  total: number;
  last7: number;
  avgConfidence: number | null;
  byModule: Record<ScanModule, number>;
  daily: { day: string; count: number }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toModule(value: string): ScanModule {
  return value === "brain" || value === "bone" ? value : "chest";
}

function toStatus(value: string): ScanStatus {
  if (value === "pending" || value === "processing" || value === "failed") return value;
  return "completed";
}

function toScan(row: Tables<"scans">): Scan {
  const probabilities: Record<string, number> = {};
  if (isRecord(row.probabilities)) {
    for (const [label, value] of Object.entries(row.probabilities)) {
      if (typeof value === "number") probabilities[label] = value;
    }
  }
  const detections = Array.isArray(row.detections)
    ? (row.detections as unknown as Detection[]).filter(isRecord)
    : [];
  return {
    id: row.id,
    module: toModule(row.module),
    patient: row.patient,
    fileName: row.file_name,
    createdAt: row.created_at,
    prediction: row.prediction,
    confidence: row.confidence,
    probabilities,
    detections,
    imagePath: row.image_path,
    imageWidth: row.image_width,
    imageHeight: row.image_height,
    gradcamPath: row.gradcam_path,
    gradcamUrl: row.gradcam_url,
    status: toStatus(row.status),
    modelVersion: row.model_version,
    notes: row.notes,
  };
}

async function currentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user) throw new Error("You are signed out. Sign in again to continue.");
  return data.user.id;
}

async function signedUrl(path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, SIGNED_URL_SECONDS);
  return data?.signedUrl ?? null;
}

export interface NewScan {
  module: ScanModule;
  patient: string;
  fileName: string;
  image: PreparedImage;
  prediction: Prediction;
}

async function uploadGradcam(
  userId: string,
  scanId: string,
  gradcam: string | undefined,
): Promise<{ gradcamPath: string | null; gradcamUrl: string | null }> {
  if (!gradcam) return { gradcamPath: null, gradcamUrl: null };
  if (gradcam.startsWith("data:")) {
    const blob = await (await fetch(gradcam)).blob();
    const ext = blob.type === "image/jpeg" ? "jpg" : "png";
    const path = `${userId}/${scanId}-gradcam.${ext}`;
    const result = await supabase.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: blob.type || "image/png", upsert: true });
    return {
      gradcamPath: result.error ? null : path,
      // Fall back to returning the data URL if Storage upload fails so visualization is never lost.
      gradcamUrl: result.error ? gradcam : null,
    };
  }
  return { gradcamPath: null, gradcamUrl: gradcam };
}

async function uploadGradcamHeatmap(
  userId: string,
  scanId: string,
  heatmap: string | undefined,
): Promise<string | null> {
  if (!heatmap || !heatmap.startsWith("data:")) return null;
  try {
    const blob = await (await fetch(heatmap)).blob();
    const path = `${userId}/${scanId}-gradcam-heatmap.png`;
    const result = await supabase.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: "image/png", upsert: true });
    return result.error ? null : path;
  } catch {
    return null;
  }
}

async function insertDiagnosisRecord(
  scanId: string,
  module: ScanModule,
  prediction: Prediction,
  gradcamPath: string | null,
  gradcamUrl: string | null,
): Promise<void> {
  const { error } = await supabase.from("diagnoses").insert({
    scan_id: scanId,
    module,
    model_name: prediction.model,
    model_version: prediction.modelVersion ?? null,
    prediction: prediction.prediction,
    confidence: prediction.confidence,
    probabilities: prediction.probabilities,
    detections: prediction.detections as unknown as Json[],
    gradcam_path: gradcamPath,
    gradcam_url: gradcamUrl,
    inference_ms: prediction.inferenceMs ?? null,
  });
  if (error) {
    throw new Error(error.message);
  }
}

export interface PendingScanInput {
  module: ScanModule;
  patient: string;
  fileName: string;
  image: PreparedImage;
}

/** Uploads the scan image to private Storage and creates a `pending` scan row before inference. */
export async function createPendingScan(input: PendingScanInput): Promise<{
  id: string;
  imagePath: string;
}> {
  const userId = await currentUserId();
  const id = crypto.randomUUID();
  const imagePath = `${userId}/${id}.jpg`;

  const upload = await supabase.storage
    .from(BUCKET)
    .upload(imagePath, input.image.blob, { contentType: "image/jpeg" });
  if (upload.error) throw new Error(upload.error.message);

  const { error } = await supabase.from("scans").insert({
    id,
    module: input.module,
    patient: input.patient.trim(),
    file_name: input.fileName,
    prediction: "Pending",
    confidence: 0,
    probabilities: {},
    detections: [],
    image_path: imagePath,
    image_width: input.image.width,
    image_height: input.image.height,
    status: "pending",
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([imagePath]);
    throw new Error(error.message);
  }
  return { id, imagePath };
}

/** Updates a scan's lifecycle status (`pending` -> `processing` -> `completed` / `failed`). */
export async function updateScanStatus(
  id: string,
  status: ScanStatus,
  notes?: string,
): Promise<void> {
  const update: { status: ScanStatus; notes?: string } = { status };
  if (notes !== undefined) update.notes = notes;
  const { error } = await supabase.from("scans").update(update).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Saves the real backend prediction on the scan row and creates a linked `diagnoses` record. */
export async function completeScanWithDiagnosis(
  scanId: string,
  module: ScanModule,
  prediction: Prediction,
): Promise<void> {
  const userId = await currentUserId();
  const [{ gradcamPath, gradcamUrl }] = await Promise.all([
    uploadGradcam(userId, scanId, prediction.gradcam),
    uploadGradcamHeatmap(userId, scanId, prediction.gradcamHeatmap),
  ]);

  const { error } = await supabase
    .from("scans")
    .update({
      prediction: prediction.prediction,
      confidence: prediction.confidence,
      probabilities: prediction.probabilities,
      detections: prediction.detections as unknown as Json[],
      gradcam_path: gradcamPath,
      gradcam_url: gradcamUrl,
      model_version: prediction.modelVersion ?? null,
      status: "completed",
    })
    .eq("id", scanId);
  if (error) {
    if (gradcamPath) await supabase.storage.from(BUCKET).remove([gradcamPath]);
    throw new Error(error.message);
  }

  await insertDiagnosisRecord(scanId, module, prediction, gradcamPath, gradcamUrl);
}

/** Saves a backend prediction, its image, and a linked diagnosis record. Returns the new scan id. */
export async function createScan(input: NewScan): Promise<string> {
  const userId = await currentUserId();
  const id = crypto.randomUUID();
  const imagePath = `${userId}/${id}.jpg`;

  const upload = await supabase.storage
    .from(BUCKET)
    .upload(imagePath, input.image.blob, { contentType: "image/jpeg" });
  if (upload.error) throw new Error(upload.error.message);

  const { gradcamPath, gradcamUrl } = await uploadGradcam(userId, id, input.prediction.gradcam);

  const { error } = await supabase.from("scans").insert({
    id,
    module: input.module,
    patient: input.patient.trim(),
    file_name: input.fileName,
    prediction: input.prediction.prediction,
    confidence: input.prediction.confidence,
    probabilities: input.prediction.probabilities,
    detections: input.prediction.detections as unknown as Json[],
    image_path: imagePath,
    image_width: input.image.width,
    image_height: input.image.height,
    gradcam_path: gradcamPath,
    gradcam_url: gradcamUrl,
    model_version: input.prediction.modelVersion ?? null,
    status: "completed",
  });
  if (error) {
    await supabase.storage.from(BUCKET).remove([imagePath, ...(gradcamPath ? [gradcamPath] : [])]);
    throw new Error(error.message);
  }
  await insertDiagnosisRecord(id, input.module, input.prediction, gradcamPath, gradcamUrl);
  return id;
}

export interface ScanListParams {
  search?: string;
  module?: ScanModule;
  page?: number;
  pageSize?: number;
}

export async function listScans(
  params: ScanListParams = {},
): Promise<{ items: ScanListItem[]; total: number }> {
  const pageSize = params.pageSize ?? HISTORY_PAGE_SIZE;
  const page = Math.max(1, params.page ?? 1);
  let query = supabase.from("scans").select("*", { count: "exact" });
  if (params.module) query = query.eq("module", params.module);
  const term = (params.search ?? "").replace(/[,()%*\\"]/g, " ").trim();
  if (term) {
    query = query.or(
      `patient.ilike.%${term}%,file_name.ilike.%${term}%,prediction.ilike.%${term}%`,
    );
  }
  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: true })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new Error(error.message);

  const scans = (data ?? []).map(toScan);
  const thumbs = new Map<string, string>();
  if (scans.length) {
    const signed = await supabase.storage.from(BUCKET).createSignedUrls(
      scans.map((s) => s.imagePath),
      SIGNED_URL_SECONDS,
    );
    for (const item of signed.data ?? []) {
      if (item.path && item.signedUrl) thumbs.set(item.path, item.signedUrl);
    }
  }
  return {
    items: scans.map((scan) => ({ ...scan, thumbUrl: thumbs.get(scan.imagePath) ?? null })),
    total: count ?? scans.length,
  };
}

export async function getScanDetail(id: string): Promise<ScanDetail | null> {
  const { data, error } = await supabase.from("scans").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const scan = toScan(data);
  const folder = scan.imagePath.split("/")[0];
  const heatmapPath =
    scan.gradcamPath && folder ? `${folder}/${scan.id}-gradcam-heatmap.png` : null;
  const [imageUrl, storedGradcam, storedHeatmap] = await Promise.all([
    signedUrl(scan.imagePath),
    signedUrl(scan.gradcamPath),
    heatmapPath ? signedUrl(heatmapPath) : Promise.resolve(null),
  ]);
  return {
    scan,
    imageUrl,
    gradcamUrl: storedGradcam ?? scan.gradcamUrl,
    gradcamHeatmapUrl: storedHeatmap,
  };
}

export async function deleteScan(scan: Scan): Promise<void> {
  const { error } = await supabase.from("scans").delete().eq("id", scan.id);
  if (error) throw new Error(error.message);
  const folder = scan.imagePath.split("/")[0];
  const paths = [scan.imagePath];
  if (scan.gradcamPath) paths.push(scan.gradcamPath);
  if (folder) paths.push(`${folder}/${scan.id}-gradcam-heatmap.png`);
  await supabase.storage.from(BUCKET).remove(paths);
}

export async function getScanStats(): Promise<ScanStats> {
  const { data, error } = await supabase.rpc("get_scan_stats", {
    p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  if (error) throw new Error(error.message);
  const raw = isRecord(data) ? data : {};
  const byModuleRaw = isRecord(raw["by_module"]) ? raw["by_module"] : {};
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const avg = raw["avg_confidence"];
  return {
    total: num(raw["total"]),
    last7: num(raw["last7"]),
    avgConfidence: typeof avg === "number" ? avg : null,
    byModule: {
      chest: num(byModuleRaw["chest"]),
      brain: num(byModuleRaw["brain"]),
      bone: num(byModuleRaw["bone"]),
    },
    daily: Array.isArray(raw["daily"])
      ? (raw["daily"] as unknown[]).filter(isRecord).map((d) => ({
          day: String(d["day"]),
          count: num(d["count"]),
        }))
      : [],
  };
}

/** Loads the stored images so a PDF report can embed them. */
export async function loadReportData(scan: Scan): Promise<ReportData> {
  const original = await supabase.storage.from(BUCKET).download(scan.imagePath);
  if (original.error) throw new Error(original.error.message);
  const report: ReportData = {
    id: scan.id,
    module: scan.module,
    patient: scan.patient,
    fileName: scan.fileName,
    createdAt: scan.createdAt,
    prediction: scan.prediction,
    confidence: scan.confidence,
    probabilities: scan.probabilities,
    image: await blobToDataUrl(original.data),
    imageWidth: scan.imageWidth,
    imageHeight: scan.imageHeight,
  };
  try {
    if (scan.gradcamPath) {
      const gradcam = await supabase.storage.from(BUCKET).download(scan.gradcamPath);
      if (gradcam.data) report.gradcam = await blobToDataUrl(gradcam.data);
    } else if (scan.gradcamUrl) {
      const response = await fetch(scan.gradcamUrl);
      if (response.ok) report.gradcam = await blobToDataUrl(await response.blob());
    }
  } catch {
    // The report is still valid without the Grad-CAM image.
  }
  return report;
}
