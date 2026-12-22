"""Environment configuration for the MediScan AI FastAPI backend.

No secrets are hardcoded here and no model paths are invented.
Configure values through environment variables or a local `backend/.env` file.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv

_backend_dir = Path(__file__).resolve().parent
load_dotenv(_backend_dir / ".env", encoding="utf-8-sig")
load_dotenv(_backend_dir.parent / ".env", encoding="utf-8-sig")


def _parse_origins(raw: str) -> list[str]:
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or ["http://localhost:8080"]


@dataclass(frozen=True)
class Settings:
    # Supabase project (used strictly to verify user access tokens via Auth API)
    supabase_url: str = field(
        default_factory=lambda: os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    )
    supabase_publishable_key: str = field(
        default_factory=lambda: os.getenv("SUPABASE_PUBLISHABLE_KEY", "").strip()
    )

    # CORS — defaults to the local MediScan frontend origin
    allowed_origins: list[str] = field(
        default_factory=lambda: _parse_origins(
            os.getenv("ALLOWED_ORIGINS", "http://localhost:8080")
        )
    )

    # Upload guardrails
    max_upload_bytes: int = field(
        default_factory=lambda: int(os.getenv("MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))
    )

    # Model artifact paths (explicitly provided via env / Colab Secrets)
    chest_model_path: str = field(default_factory=lambda: os.getenv("CHEST_MODEL_PATH", "").strip())
    chest_metadata_path: str = field(
        default_factory=lambda: os.getenv("CHEST_METADATA_PATH", "").strip()
    )
    brain_model_path: str = field(default_factory=lambda: os.getenv("BRAIN_MODEL_PATH", "").strip())
    brain_crop_contour: bool = field(
        default_factory=lambda: os.getenv("BRAIN_CROP_CONTOUR", "false").strip().lower() == "true"
    )
    brain_positive_label: str = field(
        default_factory=lambda: os.getenv("BRAIN_POSITIVE_LABEL", "Tumor").strip() or "Tumor"
    )
    bone_model_path: str = field(default_factory=lambda: os.getenv("BONE_MODEL_PATH", "").strip())
    bone_arch: str = field(
        default_factory=lambda: os.getenv("BONE_ARCH", "resnet50").strip().lower() or "resnet50"
    )
    bone_classes: str = field(default_factory=lambda: os.getenv("BONE_CLASSES", "").strip())
    bone_yaml_path: str = field(default_factory=lambda: os.getenv("BONE_YAML_PATH", "").strip())
    enable_gradcam: bool = field(
        default_factory=lambda: os.getenv("ENABLE_GRADCAM", "true").strip().lower() != "false"
    )

    # Optional backend-only remote Colab inference service URLs (NEVER exposed to frontend)
    chest_remote_url: str = field(
        default_factory=lambda: os.getenv("CHEST_REMOTE_URL", "").strip().rstrip("/")
    )
    brain_remote_url: str = field(
        default_factory=lambda: os.getenv("BRAIN_REMOTE_URL", "").strip().rstrip("/")
    )
    bone_remote_url: str = field(
        default_factory=lambda: os.getenv("BONE_REMOTE_URL", "").strip().rstrip("/")
    )
    remote_api_key: str = field(default_factory=lambda: os.getenv("REMOTE_API_KEY", "").strip())
    remote_timeout_seconds: float = field(
        default_factory=lambda: float(os.getenv("REMOTE_TIMEOUT_SECONDS", "60"))
    )

    # Optional: set to "true" ONLY if running a local isolated smoke test without Supabase env vars.
    # Leave "false" in all real environments.
    require_auth: bool = field(
        default_factory=lambda: os.getenv("REQUIRE_AUTH", "true").strip().lower() != "false"
    )


settings = Settings()
