"""Model registry for MediScan AI."""

from models.base import BaseScanModel, InvalidImageError, ModelNotConfiguredError
from models.bone import BoneXrayModel
from models.brain import BrainMriModel
from models.chest import ChestXrayModel
from schemas import ScanModule

MODEL_REGISTRY: dict[ScanModule, BaseScanModel] = {
    "chest": ChestXrayModel(),
    "brain": BrainMriModel(),
    "bone": BoneXrayModel(),
}

__all__ = [
    "BaseScanModel",
    "InvalidImageError",
    "MODEL_REGISTRY",
    "ModelNotConfiguredError",
]
