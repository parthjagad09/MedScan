"""MediScan AI — FastAPI inference backend.

Endpoints:
  GET  /               Service overview
  GET  /health         Readiness & per-model load status
  GET  /models         Model registry metadata
  POST /predict/chest  Chest X-ray inference (requires Supabase Bearer JWT)
  POST /predict/brain  Brain MRI inference (requires Supabase Bearer JWT)
  POST /predict/bone   Bone X-ray inference (requires Supabase Bearer JWT)
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, File, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from auth import CurrentUser
from config import settings
from models import MODEL_REGISTRY, InvalidImageError, ModelNotConfiguredError
from schemas import HealthResponse, ModelInfo, ModelStatus, PredictionData, PredictionEnvelope, ScanModule


_REMOTE_URLS: dict[ScanModule, str] = {}
_LOAD_ERRORS: dict[ScanModule, str] = {}
_ARCH_NAMES: dict[ScanModule, str] = {
    "chest": "DenseNet121 (TensorFlow/Keras)",
    "brain": "BrainDetectionModel CNN (TensorFlow/Keras)",
    "bone": "ResNet50/ResNet18 (PyTorch)",
}


def _get_remote_url(module: ScanModule) -> str:
    return {
        "chest": settings.chest_remote_url,
        "brain": settings.brain_remote_url,
        "bone": settings.bone_remote_url,
    }[module]


async def _check_remote_health(url: str) -> bool:
    headers = {"X-API-Key": settings.remote_api_key} if settings.remote_api_key else {}
    try:
        async with httpx.AsyncClient(timeout=4.0) as client:
            resp = await client.get(f"{url}/health", headers=headers)
            return resp.status_code == 200
    except httpx.RequestError:
        return False


async def _build_model_info(module: ScanModule) -> ModelInfo:
    model = MODEL_REGISTRY[module]
    base = model.info()
    remote_url = _get_remote_url(module)
    arch = _ARCH_NAMES[module]

    if model.is_loaded:
        return ModelInfo(
            **{
                **base.model_dump(),
                "architecture": arch,
                "mode": "local",
                "status": "loaded",
                "loaded": True,
                "configured": True,
                "notes": None,
            }
        )

    if remote_url:
        reachable = await _check_remote_health(remote_url)
        model_status: ModelStatus = "loaded" if reachable else "configured_unavailable"
        return ModelInfo(
            **{
                **base.model_dump(),
                "architecture": arch,
                "mode": "remote",
                "status": model_status,
                "loaded": reachable,
                "configured": True,
                "notes": None if reachable else "Remote Colab inference service is unreachable.",
            }
        )

    if model.model_path:
        err = _LOAD_ERRORS.get(module)
        return ModelInfo(
            **{
                **base.model_dump(),
                "architecture": arch,
                "mode": "local",
                "status": "configured_unavailable",
                "loaded": False,
                "configured": True,
                "notes": err or "Model path is configured, but the artifact could not be loaded.",
            }
        )

    return ModelInfo(
        **{
            **base.model_dump(),
            "architecture": arch,
            "mode": "none",
            "status": "not_configured",
            "loaded": False,
            "configured": False,
            "notes": (
                f"No trained artifact or remote Colab URL configured for '{module}'. "
                "See backend/MODEL_INTEGRATION_REPORT.md."
            ),
        }
    )


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Attempt to load any local models that have explicit paths configured.
    # Never load untrained weights or fabricate results.
    for module, model in MODEL_REGISTRY.items():
        if model.model_path:
            try:
                model.load()
                _LOAD_ERRORS.pop(module, None)
            except Exception as exc:
                _LOAD_ERRORS[module] = str(exc)
    yield


app = FastAPI(
    title="MediScan AI Inference API",
    version="0.1.0",
    description=(
        "FastAPI backend connecting the MediScan AI React frontend to trained "
        "Chest X-ray, Brain MRI, and Bone X-ray models (local or proxied to Google Colab)."
    ),
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/")
async def root() -> dict[str, object]:
    models_info = {name: await _build_model_info(name) for name in MODEL_REGISTRY}
    return {
        "service": "MediScan AI Inference API",
        "version": app.version,
        "endpoints": {
            "health": "/health",
            "models": "/models",
            "predict_chest": "/predict/chest",
            "predict_brain": "/predict/brain",
            "predict_bone": "/predict/bone",
        },
        "models_loaded": {name: info.loaded for name, info in models_info.items()},
        "models_status": {name: info.status for name, info in models_info.items()},
    }


@app.get("/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    models_info = {name: await _build_model_info(name) for name in MODEL_REGISTRY}
    statuses = [m.status for m in models_info.values()]
    if all(s == "loaded" for s in statuses):
        overall = "ok"
    elif any(s == "loaded" for s in statuses):
        overall = "partial"
    elif any(s == "configured_unavailable" for s in statuses):
        overall = "degraded_models_unavailable"
    else:
        overall = "degraded_models_not_loaded"
    return HealthResponse(
        status=overall,
        models=models_info,
        auth_configured=bool(settings.supabase_url and settings.supabase_publishable_key),
    )


@app.get("/models", response_model=dict[str, list[ModelInfo]])
async def list_models() -> dict[str, list[ModelInfo]]:
    infos = [await _build_model_info(name) for name in MODEL_REGISTRY]
    return {"models": infos}


async def _proxy_remote_prediction(
    module: ScanModule,
    remote_url: str,
    raw_bytes: bytes,
    filename: str,
    content_type: str,
) -> JSONResponse:
    headers = {"X-API-Key": settings.remote_api_key} if settings.remote_api_key else {}
    files = {"file": (filename or f"{module}.jpg", raw_bytes, content_type)}
    try:
        async with httpx.AsyncClient(timeout=settings.remote_timeout_seconds) as client:
            resp = await client.post(
                f"{remote_url}/predict/{module}",
                headers=headers,
                files=files,
            )
    except httpx.TimeoutException:
        return JSONResponse(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            content=PredictionEnvelope(
                success=False,
                error=f"Remote {module} inference service timed out.",
                code="MODEL_SERVICE_TIMEOUT",
            ).model_dump(),
        )
    except httpx.RequestError:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=PredictionEnvelope(
                success=False,
                error=f"Remote {module} inference service is unavailable.",
                code="MODEL_SERVICE_UNAVAILABLE",
            ).model_dump(),
        )

    try:
        payload = resp.json()
    except ValueError:
        return JSONResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content=PredictionEnvelope(
                success=False,
                error=f"Remote {module} inference service returned a non-JSON response.",
                code="INVALID_MODEL_RESPONSE",
            ).model_dump(),
        )

    if resp.status_code != 200 or not isinstance(payload, dict) or not payload.get("success"):
        err = payload.get("error") or payload.get("detail") if isinstance(payload, dict) else None
        return JSONResponse(
            status_code=resp.status_code if resp.status_code >= 400 else status.HTTP_502_BAD_GATEWAY,
            content=PredictionEnvelope(
                success=False,
                error=str(err or f"Remote {module} inference failed."),
                code="MODEL_SERVICE_ERROR",
            ).model_dump(),
        )

    try:
        validated = PredictionData.model_validate(payload["data"])
    except Exception:
        return JSONResponse(
            status_code=status.HTTP_502_BAD_GATEWAY,
            content=PredictionEnvelope(
                success=False,
                error=f"Remote {module} inference service returned invalid prediction data.",
                code="INVALID_MODEL_RESPONSE",
            ).model_dump(),
        )

    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content=PredictionEnvelope(success=True, data=validated).model_dump(),
    )


async def _run_prediction(module: ScanModule, file: UploadFile, user_id: str) -> JSONResponse:
    _verified_user_id = user_id  # Derived solely from verified Supabase JWT

    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please upload a valid image file (PNG, JPEG, or WebP).",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(raw_bytes) > settings.max_upload_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Image exceeds the {settings.max_upload_bytes // (1024 * 1024)} MB limit.",
        )

    model = MODEL_REGISTRY[module]
    remote_url = _get_remote_url(module)

    # Prefer a locally loaded real model; otherwise proxy to the configured Colab worker.
    if not model.is_loaded and remote_url:
        return await _proxy_remote_prediction(
            module,
            remote_url,
            raw_bytes,
            file.filename or f"{module}.jpg",
            file.content_type,
        )

    try:
        # Run CPU/GPU inference off the asyncio event loop so FastAPI stays responsive.
        prediction = await asyncio.to_thread(model.predict, raw_bytes)
    except InvalidImageError as exc:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content=PredictionEnvelope(
                success=False,
                error=str(exc),
                code="INVALID_IMAGE",
            ).model_dump(),
        )
    except ModelNotConfiguredError as exc:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=PredictionEnvelope(
                success=False,
                error=str(exc),
                code="MODEL_NOT_CONFIGURED",
            ).model_dump(),
        )
    except Exception:
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content=PredictionEnvelope(
                success=False,
                error=f"Unexpected error while running {module} model inference.",
                code="INFERENCE_ERROR",
            ).model_dump(),
        )

    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content=PredictionEnvelope(success=True, data=prediction).model_dump(),
    )


@app.post("/predict/chest", response_model=PredictionEnvelope)
async def predict_chest(user: CurrentUser, file: UploadFile = File(...)) -> JSONResponse:
    return await _run_prediction("chest", file, user.id)


@app.post("/predict/brain", response_model=PredictionEnvelope)
async def predict_brain(user: CurrentUser, file: UploadFile = File(...)) -> JSONResponse:
    return await _run_prediction("brain", file, user.id)


@app.post("/predict/bone", response_model=PredictionEnvelope)
async def predict_bone(user: CurrentUser, file: UploadFile = File(...)) -> JSONResponse:
    return await _run_prediction("bone", file, user.id)
