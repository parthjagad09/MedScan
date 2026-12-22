/**
 * API service layer for the MediScan diagnosis backend (FastAPI).
 * Every value shown in the app comes from a response parsed here — nothing is invented client-side.
 */

export type ScanModule = "chest" | "brain" | "bone";

const configuredBase = import.meta.env["VITE_API_BASE_URL"] as string | undefined;
export const API_BASE_URL = (configuredBase?.trim() || "http://localhost:8000").replace(/\/+$/, "");

const configuredSendAuth = import.meta.env["VITE_API_SEND_AUTH"] as string | undefined;
const SEND_AUTH_HEADER = configuredSendAuth?.trim().toLowerCase() === "true";

const configuredTimeout = Number(import.meta.env["VITE_API_TIMEOUT_MS"]);
const REQUEST_TIMEOUT_MS =
  Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 60_000;

export const API_ENDPOINTS: Record<ScanModule, string> = {
  chest: "/predict/chest",
  brain: "/predict/brain",
  bone: "/predict/bone",
};

export function getPredictionEndpoint(module: ScanModule): string {
  return `${API_BASE_URL}${API_ENDPOINTS[module]}`;
}

export interface ModelInfo {
  id: ScanModule | string;
  name?: string;
  version?: string;
  loaded: boolean;
  classes?: string[];
}

export interface HealthResponse {
  status: string;
  models?: Record<string, boolean | ModelInfo>;
}

/** Expected JSON envelope returned by FastAPI `/predict/{module}` endpoints. */
export interface PredictionEnvelope {
  success: boolean;
  data?: {
    model?: string;
    model_version?: string;
    prediction: string;
    confidence: number;
    probabilities?: Record<string, number>;
    detections?: Detection[];
    gradcam?: string;
    grad_cam?: string;
    gradcam_url?: string;
    gradcam_heatmap?: string;
    gradcam_available?: boolean;
    gradcam_error?: string;
    gradcam_layer?: string;
    inference_ms?: number;
  };
  error?: string;
  message?: string;
  detail?: unknown;
}

export interface Detection {
  label?: string;
  confidence?: number;
  /** [x1, y1, x2, y2] as returned by the backend */
  box?: [number, number, number, number];
}

export interface Prediction {
  model: string;
  modelVersion?: string;
  prediction: string;
  confidence: number;
  probabilities: Record<string, number>;
  detections: Detection[];
  /** Grad-CAM overlay image as a data URL or absolute URL, when the backend returns one */
  gradcam?: string;
  /** Standalone Grad-CAM heatmap data URL, when returned by the backend */
  gradcamHeatmap?: string;
  gradcamAvailable?: boolean;
  gradcamError?: string;
  gradcamLayer?: string;
  inferenceMs?: number;
}

export type ApiErrorKind = "network" | "server" | "invalid";

export class ApiError extends Error {
  kind: ApiErrorKind;
  constructor(kind: ApiErrorKind, message: string) {
    super(message);
    this.name = "ApiError";
    this.kind = kind;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function firstString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function firstNumber(obj: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function errorMessage(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const direct = firstString(body, ["error", "message", "detail"]);
  if (direct) return direct;
  const detail = body["detail"];
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => (isRecord(item) ? firstString(item, ["msg", "message"]) : undefined))
      .filter((m): m is string => Boolean(m));
    if (messages.length) return messages.join("; ");
  }
  return undefined;
}

function normalizeImageRef(value: string): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (v.startsWith("data:") || /^https?:\/\//i.test(v)) return v;
  if (v.length < 300) return `${API_BASE_URL}/${v.replace(/^\/+/, "")}`;
  const mime = v.startsWith("/9j/") ? "image/jpeg" : "image/png";
  return `data:${mime};base64,${v}`;
}

function parseDetections(raw: unknown): Detection[] {
  if (!Array.isArray(raw)) return [];
  const result: Detection[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const detection: Detection = {};
    const label = firstString(item, ["label", "class", "class_name", "name"]);
    if (label) detection.label = label;
    const confidence = firstNumber(item, ["confidence", "score", "conf"]);
    if (confidence !== undefined) detection.confidence = confidence;
    for (const key of ["box", "bbox", "xyxy"]) {
      const box = item[key];
      if (
        Array.isArray(box) &&
        box.length === 4 &&
        box.every((n) => typeof n === "number" && Number.isFinite(n))
      ) {
        detection.box = box as [number, number, number, number];
        break;
      }
    }
    if (detection.label || detection.box) result.push(detection);
  }
  return result;
}

/** Validates a backend response body and returns the prediction it contains. */
export function parsePredictionResponse(body: unknown, module: ScanModule): Prediction {
  if (!isRecord(body)) {
    throw new ApiError("invalid", "The diagnosis server sent a response the app could not read.");
  }
  if (body["success"] !== true) {
    throw new ApiError(
      "server",
      errorMessage(body) ?? "The diagnosis server could not analyze this image.",
    );
  }
  const data = body["data"];
  if (!isRecord(data)) {
    throw new ApiError("invalid", "The diagnosis server response is missing its result data.");
  }
  const prediction = firstString(data, ["prediction"]);
  const confidence = firstNumber(data, ["confidence"]);
  if (!prediction || confidence === undefined) {
    throw new ApiError(
      "invalid",
      "The diagnosis server response is missing a prediction or confidence value.",
    );
  }

  const probabilities: Record<string, number> = {};
  const rawProbabilities = data["probabilities"];
  if (isRecord(rawProbabilities)) {
    for (const [label, value] of Object.entries(rawProbabilities)) {
      if (typeof value === "number" && Number.isFinite(value)) probabilities[label] = value;
    }
  }

  const result: Prediction = {
    model: firstString(data, ["model"]) ?? module,
    prediction,
    confidence,
    probabilities,
    detections: parseDetections(data["detections"] ?? data["boxes"]),
  };
  const modelVersion = firstString(data, ["model_version", "version"]);
  if (modelVersion) result.modelVersion = modelVersion;
  const inferenceMs = firstNumber(data, ["inference_ms", "latency_ms"]);
  if (inferenceMs !== undefined) result.inferenceMs = inferenceMs;
  const gradcamRaw = firstString(data, [
    "gradcam",
    "grad_cam",
    "gradcam_image",
    "gradcam_url",
    "heatmap",
  ]);
  const gradcam = gradcamRaw ? normalizeImageRef(gradcamRaw) : undefined;
  if (gradcam) result.gradcam = gradcam;
  const gradcamHeatmapRaw = firstString(data, ["gradcam_heatmap"]);
  const gradcamHeatmap = gradcamHeatmapRaw ? normalizeImageRef(gradcamHeatmapRaw) : undefined;
  if (gradcamHeatmap) result.gradcamHeatmap = gradcamHeatmap;
  if (typeof data["gradcam_available"] === "boolean") {
    result.gradcamAvailable = data["gradcam_available"];
  }
  const gradcamError = firstString(data, ["gradcam_error"]);
  if (gradcamError) result.gradcamError = gradcamError;
  const gradcamLayer = firstString(data, ["gradcam_layer"]);
  if (gradcamLayer) result.gradcamLayer = gradcamLayer;
  return result;
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  if (!SEND_AUTH_HEADER) return {};
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function withTimeoutSignal(external?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternalAbort, { once: true });
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      globalThis.clearTimeout(timer);
      external?.removeEventListener("abort", onExternalAbort);
    },
  };
}

/** Checks FastAPI server readiness via GET /health. */
export async function checkBackendHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const headers = await buildAuthHeaders();
  const timeout = withTimeoutSignal(signal);
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      method: "GET",
      headers,
      signal: timeout.signal,
    });
    if (!response.ok) {
      throw new ApiError("server", `Diagnosis server health check failed (${response.status}).`);
    }
    const body = (await response.json()) as unknown;
    if (!isRecord(body)) {
      throw new ApiError("invalid", "Diagnosis server returned an invalid health response.");
    }
    return body as unknown as HealthResponse;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (timeout.didTimeout()) {
      throw new ApiError("network", `Diagnosis server at ${API_BASE_URL} timed out.`);
    }
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "network",
      `Could not reach the diagnosis server at ${API_BASE_URL}. Check that FastAPI is running and CORS is enabled.`,
    );
  } finally {
    timeout.cleanup();
  }
}

/** Queries available AI models from FastAPI GET /models. */
export async function listBackendModels(signal?: AbortSignal): Promise<ModelInfo[]> {
  const headers = await buildAuthHeaders();
  const timeout = withTimeoutSignal(signal);
  try {
    const response = await fetch(`${API_BASE_URL}/models`, {
      method: "GET",
      headers,
      signal: timeout.signal,
    });
    if (!response.ok) {
      throw new ApiError("server", `Could not fetch model list (${response.status}).`);
    }
    const body = (await response.json()) as unknown;
    const raw = Array.isArray(body)
      ? body
      : isRecord(body) && Array.isArray(body["models"])
        ? body["models"]
        : [];
    return raw.filter(isRecord).map((item) => {
      const info: ModelInfo = {
        id: firstString(item, ["id", "module"]) ?? "unknown",
        loaded: Boolean(item["loaded"] ?? item["ready"] ?? false),
      };
      const name = firstString(item, ["name"]);
      if (name) info.name = name;
      const version = firstString(item, ["version"]);
      if (version) info.version = version;
      if (Array.isArray(item["classes"])) {
        info.classes = item["classes"].filter((c): c is string => typeof c === "string");
      }
      return info;
    });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (timeout.didTimeout()) {
      throw new ApiError("network", `Diagnosis server at ${API_BASE_URL} timed out.`);
    }
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("network", `Could not reach the diagnosis server at ${API_BASE_URL}.`);
  } finally {
    timeout.cleanup();
  }
}

/** Sends an image to the matching prediction endpoint as multipart/form-data (field "file"). */
export async function predictScan(
  module: ScanModule,
  file: File,
  signal?: AbortSignal,
): Promise<Prediction> {
  const form = new FormData();
  form.append("file", file);
  const headers = await buildAuthHeaders();
  const timeout = withTimeoutSignal(signal);

  let response: Response;
  try {
    response = await fetch(getPredictionEndpoint(module), {
      method: "POST",
      headers,
      body: form,
      signal: timeout.signal,
    });
  } catch (error) {
    if (timeout.didTimeout()) {
      throw new ApiError(
        "network",
        `The diagnosis server at ${API_BASE_URL} took too long to respond. Try again.`,
      );
    }
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError(
      "network",
      `Could not reach the diagnosis server at ${API_BASE_URL}. Check that it is running and allows requests from this app.`,
    );
  } finally {
    timeout.cleanup();
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }

  if (!response.ok) {
    throw new ApiError(
      "server",
      errorMessage(body) ?? `The diagnosis server returned an error (${response.status}).`,
    );
  }
  return parsePredictionResponse(body, module);
}
