"""Pydantic response schemas matching `src/lib/api.ts` on the frontend."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

ScanModule = Literal["chest", "brain", "bone"]


class DetectionItem(BaseModel):
    label: str | None = None
    confidence: float | None = None
    box: list[float] | None = Field(default=None, min_length=4, max_length=4)


class PredictionData(BaseModel):
    model: str
    model_version: str | None = None
    prediction: str
    confidence: float = Field(ge=0.0, le=100.0)
    probabilities: dict[str, float] = Field(default_factory=dict)
    detections: list[DetectionItem] = Field(default_factory=list)
    gradcam: str | None = None
    gradcam_heatmap: str | None = None
    gradcam_available: bool = False
    gradcam_error: str | None = None
    gradcam_layer: str | None = None
    inference_ms: int | None = None


class PredictionEnvelope(BaseModel):
    success: bool
    data: PredictionData | None = None
    error: str | None = None
    code: str | None = None


ModelStatus = Literal["loaded", "configured_unavailable", "not_configured"]


class ModelInfo(BaseModel):
    id: ScanModule
    name: str
    architecture: str | None = None
    version: str | None = None
    mode: Literal["local", "remote", "none"] = "none"
    status: ModelStatus = "not_configured"
    loaded: bool
    configured: bool
    classes: list[str]
    notes: str | None = None


class HealthResponse(BaseModel):
    status: str
    models: dict[str, ModelInfo]
    auth_configured: bool
