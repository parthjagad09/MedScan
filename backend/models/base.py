"""Shared interface for MediScan AI model integration modules.

Each modality (`chest`, `brain`, `bone`) implements its own module so original
Colab preprocessing, class ordering, architecture loading, and post-processing
remain isolated and faithful to the trained notebooks.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from io import BytesIO

from PIL import Image, UnidentifiedImageError

from schemas import ModelInfo, PredictionData, ScanModule


class ModelNotConfiguredError(RuntimeError):
    """Raised when a model's real weights or notebook inference code are not wired up yet."""

    def __init__(self, module: ScanModule, message: str) -> None:
        super().__init__(message)
        self.module = module


class InvalidImageError(ValueError):
    """Raised when an uploaded file cannot be decoded as a valid image."""


def decode_image_bytes(raw_bytes: bytes) -> Image.Image:
    """Safely decode raw upload bytes into a PIL Image."""
    try:
        image = Image.open(BytesIO(raw_bytes))
        image.load()
        return image
    except (UnidentifiedImageError, OSError) as exc:
        raise InvalidImageError("Uploaded file is not a valid image.") from exc


class BaseScanModel(ABC):
    module: ScanModule
    name: str
    classes: list[str]

    @property
    @abstractmethod
    def model_path(self) -> str:
        """Filesystem path to the trained model artifact (from environment variable)."""

    @property
    @abstractmethod
    def is_loaded(self) -> bool:
        """True only after real trained weights are loaded into memory."""

    @abstractmethod
    def load(self) -> None:
        """Load the real trained model artifact into memory."""

    @abstractmethod
    def predict(self, raw_bytes: bytes) -> PredictionData:
        """Run real preprocessing + inference and return PredictionData."""

    def info(self) -> ModelInfo:
        return ModelInfo(
            id=self.module,
            name=self.name,
            loaded=self.is_loaded,
            configured=bool(self.model_path),
            classes=list(self.classes),
            notes=(
                None
                if self.is_loaded
                else (
                    "Placeholder module — wire original Colab preprocessing, "
                    "model loader, and class index order before enabling inference."
                )
            ),
        )
