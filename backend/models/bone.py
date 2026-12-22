"""Bone X-ray fracture model integration module (extracted from `Copy_of_fracture.ipynb`).

Architecture:
  - Supports PyTorch `resnet18` or `resnet50` checkpoints (auto-detected from checkpoint metadata
    or configured via `BONE_ARCH`).

Preprocessing (Cells 7, 13, 14):
  - RGB image
  - `Resize((224, 224))`
  - `ToTensor()`
  - `Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])`

Class names:
  - Auto-loaded from checkpoint['classes'] when saved in `bone_model.pth`.
  - Otherwise falls back to `BONE_CLASSES`, `BONE_YAML_PATH`, or `data.yaml` 10-class list.

Grad-CAM:
  - Target layer: `model.layer4[-1].conv2` (localized top-15% activation overlay from Cell 14)
  - Pure NumPy + Pillow Jet colormap (zero `cv2` dependency required)
"""

from __future__ import annotations

import base64
import time
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from config import settings
from models.base import BaseScanModel, ModelNotConfiguredError, decode_image_bytes
from schemas import PredictionData, ScanModule

DEFAULT_CLASSES = [
    "Comminuted",
    "Greenstick",
    "Healthy",
    "Linear",
    "Oblique Displaced",
    "Oblique",
    "Segmental",
    "Spiral",
    "Transverse Displaced",
    "Transverse",
]

IMAGENET_MEAN = [0.485, 0.456, 0.406]
IMAGENET_STD = [0.229, 0.224, 0.225]
TARGET_LAYER_NAME = "layer4[-1].conv2"


def _encode_png_data_url(image: Image.Image) -> str:
    buf = BytesIO()
    image.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def _apply_jet_colormap(heatmap_01: np.ndarray) -> np.ndarray:
    """Apply a standard Jet colormap (RGB uint8) to a [0, 1] 2D heatmap without requiring cv2."""
    v = np.clip(heatmap_01, 0.0, 1.0)
    r = np.clip(1.5 - np.abs(4.0 * v - 3.0), 0.0, 1.0)
    g = np.clip(1.5 - np.abs(4.0 * v - 2.0), 0.0, 1.0)
    b = np.clip(1.5 - np.abs(4.0 * v - 1.0), 0.0, 1.0)
    return np.uint8(np.stack([r, g, b], axis=-1) * 255.0)


def _resolve_classes(checkpoint_classes: list[str] | None = None) -> list[str]:
    if checkpoint_classes:
        return [str(c) for c in checkpoint_classes]
    if settings.bone_classes:
        parsed = [c.strip() for c in settings.bone_classes.split(",") if c.strip()]
        if parsed:
            return parsed
    if settings.bone_yaml_path:
        yaml_path = Path(settings.bone_yaml_path)
        if yaml_path.is_file():
            import yaml  # noqa: PLC0415

            data = yaml.safe_load(yaml_path.read_text(encoding="utf-8"))
            names = data.get("names") if isinstance(data, dict) else None
            if isinstance(names, list) and names:
                return [str(n) for n in names]
    return list(DEFAULT_CLASSES)


class BoneXrayModel(BaseScanModel):
    module: ScanModule = "bone"
    name = "Bone Fracture Classifier (PyTorch ResNet)"
    classes = list(DEFAULT_CLASSES)

    def __init__(self) -> None:
        self._model = None
        self._device = None
        self._transform = None
        self._arch = settings.bone_arch

    @property
    def model_path(self) -> str:
        return settings.bone_model_path

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def load(self) -> None:
        if not self.model_path:
            raise ModelNotConfiguredError(
                self.module,
                "BONE_MODEL_PATH is not set. Point it to your trained `bone_model.pth` checkpoint.",
            )
        path = Path(self.model_path)
        if not path.is_file():
            raise ModelNotConfiguredError(
                self.module,
                f"Bone X-ray checkpoint not found at '{path}'. Check BONE_MODEL_PATH.",
            )

        import torch  # noqa: PLC0415
        import torch.nn as nn  # noqa: PLC0415
        from torchvision import models, transforms  # noqa: PLC0415

        self._device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self._transform = transforms.Compose(
            [
                transforms.Resize((224, 224)),
                transforms.ToTensor(),
                transforms.Normalize(mean=IMAGENET_MEAN, std=IMAGENET_STD),
            ]
        )

        checkpoint = torch.load(str(path), map_location=self._device, weights_only=False)
        if isinstance(checkpoint, nn.Module):
            model = checkpoint
            self.classes = _resolve_classes()
        else:
            ckpt_dict = checkpoint if isinstance(checkpoint, dict) else {}
            state_dict = ckpt_dict.get("state_dict", checkpoint)
            ckpt_classes = ckpt_dict.get("classes")
            self.classes = _resolve_classes(
                ckpt_classes if isinstance(ckpt_classes, list) else None
            )
            num_classes = int(ckpt_dict.get("num_classes", len(self.classes)))
            arch = str(ckpt_dict.get("architecture", settings.bone_arch)).lower()
            self._arch = arch

            if arch == "resnet18":
                model = models.resnet18(weights=None)
            else:
                model = models.resnet50(weights=None)
            model.fc = nn.Linear(model.fc.in_features, num_classes)
            model.load_state_dict(state_dict)

        model = model.to(self._device)
        model.eval()
        self._model = model
        self.name = f"Bone Fracture Classifier (PyTorch {self._arch.upper()})"

    def _compute_gradcam(
        self,
        input_tensor,
        pred_idx: int,
        original_rgb: Image.Image,
    ) -> tuple[str | None, str | None, str | None]:
        """Compute pure NumPy/Pillow Grad-CAM overlay & heatmap for `layer4[-1].conv2`."""
        if not settings.enable_gradcam:
            return None, None, "Grad-CAM is disabled (ENABLE_GRADCAM=false)."
        if self._model is None:
            return None, None, "Bone X-ray model is not loaded."

        try:
            target_layer = self._model.layer4[-1].conv2
            gradients = []
            activations = []

            def save_gradient(grad):
                gradients.append(grad)

            def forward_hook(_module, _inp, out):
                activations.append(out)
                out.register_hook(save_gradient)

            hook = target_layer.register_forward_hook(forward_hook)
            try:
                grad_input = input_tensor.detach().clone().requires_grad_(True)
                out = self._model(grad_input)
                self._model.zero_grad()
                score = out[0, pred_idx]
                score.backward()
            finally:
                hook.remove()

            if not gradients or not activations:
                return None, None, "Grad-CAM hooks did not capture activations or gradients."

            grads = gradients[-1].detach().cpu().numpy()[0]
            acts = activations[-1].detach().cpu().numpy()[0]
            weights = np.mean(grads, axis=(1, 2))
            cam = np.zeros(acts.shape[1:], dtype=np.float32)
            for i, w in enumerate(weights):
                cam += w * acts[i, :, :]

            cam = np.maximum(cam, 0.0)
            cam_max = float(cam.max())
            if cam_max <= 1e-8:
                return None, None, "Grad-CAM produced a zero activation map for this image."
            cam = (cam - float(cam.min())) / (cam_max - float(cam.min()) + 1e-8)

            orig_w, orig_h = original_rgb.size
            cam_u8 = np.uint8(np.clip(cam, 0.0, 1.0) * 255.0)
            cam_resized = np.asarray(
                Image.fromarray(cam_u8).resize((orig_w, orig_h), Image.Resampling.BILINEAR),
                dtype=np.float32,
            ) / 255.0

            # Smooth slightly and apply Jet colormap
            threshold = float(np.percentile(cam_resized, 85))
            localized = np.where(cam_resized >= threshold, cam_resized, 0.0)
            localized_img = Image.fromarray(np.uint8(np.clip(localized, 0.0, 1.0) * 255.0)).filter(
                ImageFilter.GaussianBlur(radius=2)
            )
            localized_01 = np.asarray(localized_img, dtype=np.float32) / 255.0

            heatmap_rgb = _apply_jet_colormap(localized_01)
            orig_np = np.asarray(original_rgb, dtype=np.float32)
            overlay_rgb = np.uint8(
                np.clip(0.6 * orig_np + 0.4 * heatmap_rgb.astype(np.float32), 0, 255)
            )
            return (
                _encode_png_data_url(Image.fromarray(overlay_rgb)),
                _encode_png_data_url(Image.fromarray(heatmap_rgb)),
                None,
            )
        except Exception as exc:
            return None, None, f"Grad-CAM generation failed: {exc}"

    def predict(self, raw_bytes: bytes) -> PredictionData:
        if not self.is_loaded or self._transform is None or self._device is None:
            raise ModelNotConfiguredError(
                self.module,
                "Bone X-ray model is not loaded. Set BONE_MODEL_PATH to your trained "
                "`bone_model.pth` checkpoint and restart the server.",
            )

        import torch  # noqa: PLC0415
        import torch.nn.functional as F  # noqa: PLC0415

        start = time.perf_counter()
        rgb = decode_image_bytes(raw_bytes).convert("RGB")
        input_tensor = self._transform(rgb).unsqueeze(0).to(self._device)

        with torch.no_grad():
            outputs = self._model(input_tensor)
            probs = F.softmax(outputs, dim=1).cpu().numpy()[0]

        if probs.shape[0] != len(self.classes):
            raise ModelNotConfiguredError(
                self.module,
                f"Bone X-ray model returned {probs.shape[0]} classes, but BONE_CLASSES has "
                f"{len(self.classes)} ({self.classes}). Align BONE_CLASSES with your checkpoint.",
            )

        pred_idx = int(np.argmax(probs))
        probabilities = {
            label: round(float(probs[i]) * 100.0, 2) for i, label in enumerate(self.classes)
        }
        predicted_label = self.classes[pred_idx]
        confidence = round(float(probs[pred_idx]) * 100.0, 2)
        gradcam_overlay, gradcam_heatmap, gradcam_error = self._compute_gradcam(
            input_tensor, pred_idx, rgb
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)

        return PredictionData(
            model=self.module,
            model_version="v1.0",
            prediction=predicted_label,
            confidence=confidence,
            probabilities=probabilities,
            detections=[],
            gradcam=gradcam_overlay,
            gradcam_heatmap=gradcam_heatmap,
            gradcam_available=gradcam_overlay is not None,
            gradcam_error=gradcam_error,
            gradcam_layer=TARGET_LAYER_NAME if gradcam_overlay is not None else None,
            inference_ms=elapsed_ms,
        )
