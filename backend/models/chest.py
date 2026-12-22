"""Chest X-ray model integration module (extracted from `Copy_of_Covid.ipynb`).

Architecture (Cells 28, 36, 47):
  DenseNet121(weights='imagenet', include_top=False, input_shape=(224, 224, 3))
  -> GlobalAveragePooling2D()
  -> Dense(128, activation='relu')
  -> Dropout(0.3)
  -> Dense(3, activation='softmax')

Preprocessing (Cells 4, 18, 24, 33, 39):
  - RGB image resized to (224, 224)
  - Float32 array scaled by 1.0 / 255.0 (range [0, 1])
  - Batch dimension added: shape (1, 224, 224, 3)

Class index mapping (from `train_gen.class_indices` output in Cells 27 & 46):
  0 -> COVID (displayed as "COVID-19")
  1 -> Normal
  2 -> Viral Pneumonia

Grad-CAM:
  - Last convolutional layer: `conv5_block16_concat`
  - Works when loaded as a `.keras`/`.h5` Functional model; skipped gracefully
    when loaded from a TensorFlow SavedModel directory via `TFSMLayer`.

Supported artifact formats:
  - `.keras` / `.h5` Keras model file
  - Exported TensorFlow SavedModel directory (e.g. `/content/chest_model` containing `saved_model.pb`)
"""

from __future__ import annotations

import base64
import json
import time
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

from config import settings
from models.base import BaseScanModel, ModelNotConfiguredError, decode_image_bytes
from schemas import PredictionData, ScanModule

INPUT_SIZE = (224, 224)
LAST_CONV_LAYER = "conv5_block16_concat"
DEFAULT_CLASSES = ["COVID-19", "Normal", "Viral Pneumonia"]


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


def _build_densenet_classifier(num_classes: int = 3):
    """Exact architecture from `Copy_of_Covid.ipynb` Cell 28 (with weights=None for checkpoint loading)."""
    import tensorflow as tf  # noqa: PLC0415
    from tensorflow.keras import layers, models  # noqa: PLC0415

    base_model = tf.keras.applications.DenseNet121(
        weights=None,
        include_top=False,
        input_shape=(INPUT_SIZE[0], INPUT_SIZE[1], 3),
    )
    return models.Sequential(
        [
            base_model,
            layers.GlobalAveragePooling2D(),
            layers.Dense(128, activation="relu"),
            layers.Dropout(0.3),
            layers.Dense(num_classes, activation="softmax"),
        ]
    )


def _load_keras_weights_compat(model_path: Path):
    """Fallback for `.keras` archives saved by a newer Keras 3.x (e.g. 3.15.x `input_axes`/`output_axes`).

    Preserves 100% of the trained weights verbatim without retraining or modifying values.
    """
    import tempfile  # noqa: PLC0415
    import zipfile  # noqa: PLC0415

    with zipfile.ZipFile(model_path, "r") as zf:
        if "model.weights.h5" not in zf.namelist():
            raise ModelNotConfiguredError(
                "chest",
                f"Archive '{model_path}' does not contain model.weights.h5.",
            )
        with tempfile.NamedTemporaryFile(suffix=".weights.h5", delete=False) as tmp:
            tmp.write(zf.read("model.weights.h5"))
            tmp_path = Path(tmp.name)

    try:
        model = _build_densenet_classifier(num_classes=len(DEFAULT_CLASSES))
        model.load_weights(str(tmp_path))
        return model
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass


def _load_keras_or_saved_model(model_path: Path):
    """Load a `.keras`/`.h5` file or a TensorFlow SavedModel directory."""
    import tensorflow as tf  # noqa: PLC0415

    if model_path.is_dir():
        # Handle nested zip extraction like `/content/chest_model/chest_model`
        candidate = model_path
        if not (candidate / "saved_model.pb").exists():
            nested = [p for p in candidate.iterdir() if p.is_dir() and (p / "saved_model.pb").exists()]
            if nested:
                candidate = nested[0]
            else:
                raise ModelNotConfiguredError(
                    "chest",
                    f"No saved_model.pb found under {model_path}.",
                )

        # SavedModel exported with `model.export(...)` exposes endpoint 'serve' or 'serving_default'
        loaded = tf.saved_model.load(str(candidate))
        signatures = getattr(loaded, "signatures", {})
        if "serve" in signatures:
            fn = signatures["serve"]
        elif "serving_default" in signatures:
            fn = signatures["serving_default"]
        else:
            raise ModelNotConfiguredError(
                "chest",
                f"SavedModel at {candidate} has no 'serve' or 'serving_default' signature.",
            )
        return fn, "saved_model"

    try:
        keras_model = tf.keras.models.load_model(str(model_path), compile=False)
        return keras_model, "keras"
    except TypeError as exc:
        if model_path.suffix.lower() == ".keras" and (
            "input_axes" in str(exc)
            or "output_axes" in str(exc)
            or "quantization_config" in str(exc)
        ):
            return _load_keras_weights_compat(model_path), "keras"
        raise


class ChestXrayModel(BaseScanModel):
    module: ScanModule = "chest"
    name = "Chest X-ray Classifier (DenseNet121)"
    classes = list(DEFAULT_CLASSES)

    def __init__(self) -> None:
        self._model = None
        self._mode: str | None = None
        self._version = "v1.0"
        self._conv_model = None
        self._tail_layers: list = []
        self._head_layers: list = []

    @property
    def model_path(self) -> str:
        return settings.chest_model_path

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _load_metadata_labels(self, model_path: Path) -> None:
        meta_path = Path(settings.chest_metadata_path) if settings.chest_metadata_path else None
        if not meta_path:
            for candidate in (
                model_path.parent / "chest_metadata.json",
                model_path / "chest_metadata.json",
            ):
                if candidate.is_file():
                    meta_path = candidate
                    break
        if not meta_path or not meta_path.is_file():
            return
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if isinstance(meta.get("model_version"), str) and meta["model_version"].strip():
                self._version = meta["model_version"].strip()
            labels = meta.get("labels")
            if isinstance(labels, list) and len(labels) == 3 and all(isinstance(x, str) for x in labels):
                self.classes = [str(x).strip() for x in labels]
        except (OSError, json.JSONDecodeError):
            pass

    def _prepare_gradcam_graph(self) -> None:
        """Cache the DenseNet121 conv extractor and remaining tail/head layers once at load time."""
        self._conv_model = None
        self._tail_layers = []
        self._head_layers = []
        if self._mode != "keras" or self._model is None:
            return
        import tensorflow as tf  # noqa: PLC0415

        model = self._model
        # Case 1: Sequential([densenet121, global_average_pooling2d, dense, dropout, dense_1])
        base_idx = None
        base_layer = None
        for idx, layer in enumerate(model.layers):
            if hasattr(layer, "get_layer"):
                try:
                    layer.get_layer(LAST_CONV_LAYER)
                    base_idx = idx
                    base_layer = layer
                    break
                except ValueError:
                    continue

        if base_layer is not None and base_idx is not None:
            conv_layer = base_layer.get_layer(LAST_CONV_LAYER)
            conv_idx = base_layer.layers.index(conv_layer)
            self._conv_model = tf.keras.Model(
                inputs=base_layer.input,
                outputs=conv_layer.output,
            )
            self._tail_layers = base_layer.layers[conv_idx + 1 :]
            self._head_layers = model.layers[base_idx + 1 :]
            return

        # Case 2: Flat Functional model containing `conv5_block16_concat` directly
        try:
            conv_layer = model.get_layer(LAST_CONV_LAYER)
            self._conv_model = tf.keras.Model(
                inputs=model.inputs,
                outputs=[conv_layer.output, model.output],
            )
        except ValueError:
            self._conv_model = None

    def load(self) -> None:
        if not self.model_path:
            raise ModelNotConfiguredError(
                self.module,
                "CHEST_MODEL_PATH is not set. Point it to your exported chest_model directory "
                "or .keras/.h5 file in Google Drive.",
            )
        path = Path(self.model_path)
        if not path.exists():
            raise ModelNotConfiguredError(
                self.module,
                f"Chest X-ray model artifact not found at '{path}'. Check CHEST_MODEL_PATH.",
            )
        self._load_metadata_labels(path)
        self._model, self._mode = _load_keras_or_saved_model(path)
        self._prepare_gradcam_graph()

    def _preprocess(self, image: Image.Image) -> tuple[np.ndarray, Image.Image]:
        rgb = image.convert("RGB")
        resized = rgb.resize(INPUT_SIZE, Image.Resampling.BILINEAR)
        arr = np.asarray(resized, dtype=np.float32) / 255.0
        batch = np.expand_dims(arr, axis=0)
        return batch, rgb

    def _compute_gradcam(
        self,
        batch: np.ndarray,
        original_rgb: Image.Image,
        pred_idx: int,
    ) -> tuple[str | None, str | None, str | None]:
        """Compute Grad-CAM overlay & standalone heatmap for the predicted class.

        Returns `(overlay_data_url, heatmap_data_url, error_message)`.
        Uses pure TensorFlow + NumPy + Pillow (no OpenCV dependency required).
        """
        if not settings.enable_gradcam:
            return None, None, "Grad-CAM is disabled (ENABLE_GRADCAM=false)."
        if self._mode != "keras" or self._model is None:
            return None, None, "Grad-CAM requires a .keras/.h5 model (not available for SavedModel)."
        if self._conv_model is None:
            return None, None, f"Could not locate convolutional layer '{LAST_CONV_LAYER}' in model."

        try:
            import tensorflow as tf  # noqa: PLC0415

            batch_tensor = tf.constant(batch, dtype=tf.float32)
            with tf.GradientTape() as tape:
                if self._head_layers or self._tail_layers:
                    conv_outputs = self._conv_model(batch_tensor, training=False)
                    tape.watch(conv_outputs)
                    x = conv_outputs
                    for layer in self._tail_layers:
                        x = layer(x, training=False)
                    for layer in self._head_layers:
                        x = layer(x, training=False)
                    predictions = x
                else:
                    conv_outputs, predictions = self._conv_model(batch_tensor, training=False)
                loss = predictions[:, pred_idx]

            grads = tape.gradient(loss, conv_outputs)
            if grads is None:
                return None, None, "Gradient computation returned None for the target layer."

            pooled_grads = tf.reduce_mean(grads, axis=(0, 1, 2))
            heatmap_tensor = tf.reduce_sum(conv_outputs[0] * pooled_grads, axis=-1)
            heatmap_tensor = tf.maximum(heatmap_tensor, 0.0)
            max_val = float(tf.reduce_max(heatmap_tensor))
            if max_val <= 1e-8:
                return None, None, "Grad-CAM produced a zero activation map for this image."

            heatmap_01 = (heatmap_tensor / max_val).numpy().astype(np.float32)

            # Resize heatmap to match original uploaded image dimensions
            orig_w, orig_h = original_rgb.size
            heatmap_u8 = np.uint8(np.clip(heatmap_01, 0.0, 1.0) * 255.0)
            heatmap_resized_img = Image.fromarray(heatmap_u8).resize(
                (orig_w, orig_h), Image.Resampling.BILINEAR
            )
            heatmap_resized_01 = np.asarray(heatmap_resized_img, dtype=np.float32) / 255.0
            heatmap_rgb = _apply_jet_colormap(heatmap_resized_01)

            orig_np = np.asarray(original_rgb, dtype=np.float32)
            overlay_rgb = np.uint8(np.clip(0.6 * orig_np + 0.4 * heatmap_rgb.astype(np.float32), 0, 255))

            overlay_url = _encode_png_data_url(Image.fromarray(overlay_rgb))
            heatmap_url = _encode_png_data_url(Image.fromarray(heatmap_rgb))
            return overlay_url, heatmap_url, None
        except Exception as exc:
            # Grad-CAM is supplementary; never fail a real prediction because of visualization.
            return None, None, f"Grad-CAM generation failed: {exc}"

    def predict(self, raw_bytes: bytes) -> PredictionData:
        if not self.is_loaded:
            raise ModelNotConfiguredError(
                self.module,
                "Chest X-ray model is not loaded. Set CHEST_MODEL_PATH to your trained "
                "chest_model artifact in Google Drive and restart the server.",
            )

        start = time.perf_counter()
        image = decode_image_bytes(raw_bytes)
        batch, original_rgb = self._preprocess(image)

        if self._mode == "saved_model":
            import tensorflow as tf  # noqa: PLC0415

            outputs = self._model(tf.constant(batch, dtype=tf.float32))
            if isinstance(outputs, dict):
                tensor = next(iter(outputs.values()))
            else:
                tensor = outputs
            raw_probs = np.asarray(tensor, dtype=np.float32)[0]
        else:
            raw_probs = np.asarray(self._model.predict(batch, verbose=0), dtype=np.float32)[0]

        if raw_probs.shape[0] != len(self.classes):
            raise ModelNotConfiguredError(
                self.module,
                f"Chest X-ray model returned {raw_probs.shape[0]} output classes, "
                f"expected {len(self.classes)} ({self.classes}). "
                "Ensure CHEST_MODEL_PATH points to the trained 3-class DenseNet121 model.",
            )

        pred_idx = int(np.argmax(raw_probs))
        probabilities = {
            label: round(float(raw_probs[i]) * 100.0, 2) for i, label in enumerate(self.classes)
        }
        predicted_label = self.classes[pred_idx]
        confidence = round(float(raw_probs[pred_idx]) * 100.0, 2)
        gradcam_overlay, gradcam_heatmap, gradcam_error = self._compute_gradcam(
            batch, original_rgb, pred_idx
        )
        elapsed_ms = int((time.perf_counter() - start) * 1000)

        return PredictionData(
            model=self.module,
            model_version=self._version,
            prediction=predicted_label,
            confidence=confidence,
            probabilities=probabilities,
            detections=[],
            gradcam=gradcam_overlay,
            gradcam_heatmap=gradcam_heatmap,
            gradcam_available=gradcam_overlay is not None,
            gradcam_error=gradcam_error,
            gradcam_layer=LAST_CONV_LAYER if gradcam_overlay is not None else None,
            inference_ms=elapsed_ms,
        )
