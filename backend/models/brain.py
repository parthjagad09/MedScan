"""Brain MRI model integration module (extracted from `Copy_of_Brain_Tumor_Detection.ipynb`).

Architecture (`BrainDetectionModel`, Cell 17):
  Input((240, 240, 3))
  -> ZeroPadding2D((2, 2))
  -> Conv2D(32, (7, 7), strides=(1, 1), name='conv0')
  -> BatchNormalization(axis=3, name='bn0')
  -> Activation('relu')
  -> MaxPooling2D((4, 4), name='max_pool0')
  -> MaxPooling2D((4, 4), name='max_pool1')
  -> Flatten()
  -> Dense(1, activation='sigmoid', name='fc')

Preprocessing (Cells 4, 6, 45, 49, 60, 66, 67):
  - RGB image
  - Optional `crop_brain_contour` (enable via `BRAIN_CROP_CONTOUR=true`; defaults to `false`
    to match the notebook's inference cells)
  - Resize to (240, 240)
  - Scale by 1.0 / 255.0 (range [0, 1])

Class mapping (Cells 6, 46, 60):
  - Binary sigmoid output shape (1, 1): `p = float(y_prob[0][0])`
  - `p <= 0.5` -> "Normal" (confidence = `(1 - p) * 100`)
  - `p > 0.5`  -> `BRAIN_POSITIVE_LABEL` (default "Tumor"; notebook printed "Abnormal")
"""

from __future__ import annotations

import base64
import tempfile
import time
import zipfile
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image

from config import settings
from models.base import BaseScanModel, ModelNotConfiguredError, decode_image_bytes
from schemas import PredictionData, ScanModule

INPUT_SIZE = (240, 240)
LAST_CONV_LAYER = "conv0"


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


def _crop_brain_contour(rgb_array: np.ndarray) -> np.ndarray:
    """Exact brain contour crop helper from `Copy_of_Brain_Tumor_Detection.ipynb` Cell 4."""
    import cv2  # noqa: PLC0415

    gray = cv2.cvtColor(rgb_array, cv2.COLOR_RGB2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    thresh = cv2.threshold(gray, 45, 255, cv2.THRESH_BINARY)[1]
    thresh = cv2.erode(thresh, None, iterations=2)
    thresh = cv2.dilate(thresh, None, iterations=2)

    contours, _ = cv2.findContours(thresh.copy(), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return rgb_array

    c = max(contours, key=cv2.contourArea)
    ext_left = tuple(c[c[:, :, 0].argmin()][0])
    ext_right = tuple(c[c[:, :, 0].argmax()][0])
    ext_top = tuple(c[c[:, :, 1].argmin()][0])
    ext_bot = tuple(c[c[:, :, 1].argmax()][0])

    cropped = rgb_array[ext_top[1] : ext_bot[1], ext_left[0] : ext_right[0]]
    return cropped if cropped.size > 0 else rgb_array


def _build_brain_cnn():
    """Exact `BrainDetectionModel` architecture from `Copy_of_Brain_Tumor_Detection.ipynb` Cell 17."""
    from tensorflow.keras.layers import (  # noqa: PLC0415
        Activation,
        BatchNormalization,
        Conv2D,
        Dense,
        Flatten,
        Input,
        MaxPooling2D,
        ZeroPadding2D,
    )
    from tensorflow.keras.models import Model  # noqa: PLC0415

    x_input = Input((INPUT_SIZE[0], INPUT_SIZE[1], 3))
    x = ZeroPadding2D((2, 2))(x_input)
    x = Conv2D(32, (7, 7), strides=(1, 1), name="conv0")(x)
    x = BatchNormalization(axis=3, name="bn0")(x)
    x = Activation("relu")(x)
    x = MaxPooling2D((4, 4), name="max_pool0")(x)
    x = MaxPooling2D((4, 4), name="max_pool1")(x)
    x = Flatten()(x)
    x = Dense(1, activation="sigmoid", name="fc")(x)
    return Model(inputs=x_input, outputs=x, name="BrainDetectionModel")


def _load_keras_weights_compat(model_path: Path):
    """Fallback for `.keras` archives saved by a newer Keras 3.x (e.g. 3.15 `input_axes`/`output_axes`)."""
    with zipfile.ZipFile(model_path, "r") as zf:
        if "model.weights.h5" not in zf.namelist():
            raise ModelNotConfiguredError(
                "brain",
                f"Archive '{model_path}' does not contain model.weights.h5.",
            )
        with tempfile.NamedTemporaryFile(suffix=".weights.h5", delete=False) as tmp:
            tmp.write(zf.read("model.weights.h5"))
            tmp_path = Path(tmp.name)

    try:
        model = _build_brain_cnn()
        model.load_weights(str(tmp_path))
        return model
    finally:
        try:
            tmp_path.unlink(missing_ok=True)
        except OSError:
            pass


def _load_keras_or_saved_model(model_path: Path):
    import tensorflow as tf  # noqa: PLC0415

    if model_path.is_dir():
        candidate = model_path
        if not (candidate / "saved_model.pb").exists():
            nested = [p for p in candidate.iterdir() if p.is_dir() and (p / "saved_model.pb").exists()]
            if nested:
                candidate = nested[0]
            else:
                raise ModelNotConfiguredError(
                    "brain",
                    f"No saved_model.pb found under {model_path}.",
                )
        loaded = tf.saved_model.load(str(candidate))
        signatures = getattr(loaded, "signatures", {})
        if "serve" in signatures:
            return signatures["serve"], "saved_model"
        if "serving_default" in signatures:
            return signatures["serving_default"], "saved_model"
        raise ModelNotConfiguredError(
            "brain",
            f"SavedModel at {candidate} has no 'serve' or 'serving_default' signature.",
        )

    try:
        return tf.keras.models.load_model(str(model_path), compile=False), "keras"
    except TypeError as exc:
        if model_path.suffix.lower() == ".keras" and (
            "input_axes" in str(exc)
            or "output_axes" in str(exc)
            or "quantization_config" in str(exc)
        ):
            return _load_keras_weights_compat(model_path), "keras"
        raise


class BrainMriModel(BaseScanModel):
    module: ScanModule = "brain"
    name = "Brain MRI Tumor Classifier (BrainDetectionModel CNN)"
    classes = ["Normal", settings.brain_positive_label]

    def __init__(self) -> None:
        self._model = None
        self._mode: str | None = None
        self._grad_model = None
        self._conv_layer_name: str | None = None

    @property
    def model_path(self) -> str:
        return settings.brain_model_path

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _prepare_gradcam_graph(self) -> None:
        self._grad_model = None
        self._conv_layer_name = None
        if self._mode != "keras" or self._model is None:
            return
        import tensorflow as tf  # noqa: PLC0415

        layer_name = None
        for layer in reversed(self._model.layers):
            if "conv" in layer.name:
                layer_name = layer.name
                break
        if not layer_name:
            return
        self._conv_layer_name = layer_name
        self._grad_model = tf.keras.models.Model(
            inputs=self._model.inputs,
            outputs=[self._model.get_layer(layer_name).output, self._model.output],
        )

    def load(self) -> None:
        if not self.model_path:
            raise ModelNotConfiguredError(
                self.module,
                "BRAIN_MODEL_PATH is not set. Point it to `brain_model.keras` "
                "or the exported `brain_model` SavedModel directory.",
            )
        path = Path(self.model_path)
        if not path.exists():
            raise ModelNotConfiguredError(
                self.module,
                f"Brain MRI model artifact not found at '{path}'. Check BRAIN_MODEL_PATH.",
            )
        self.classes = ["Normal", settings.brain_positive_label]
        self._model, self._mode = _load_keras_or_saved_model(path)
        self._prepare_gradcam_graph()

    def _preprocess(self, image: Image.Image) -> tuple[np.ndarray, Image.Image]:
        rgb = image.convert("RGB")
        rgb_np = np.asarray(rgb, dtype=np.uint8)

        if settings.brain_crop_contour:
            try:
                rgb_np = _crop_brain_contour(rgb_np)
            except Exception:
                pass

        cropped_rgb = Image.fromarray(rgb_np)
        resized = cropped_rgb.resize(INPUT_SIZE, Image.Resampling.BICUBIC)
        resized_np = np.asarray(resized, dtype=np.float32) / 255.0
        batch = np.expand_dims(resized_np, axis=0)
        return batch, cropped_rgb

    def _compute_gradcam(
        self,
        batch: np.ndarray,
        original_rgb: Image.Image,
    ) -> tuple[str | None, str | None, str | None]:
        """Compute pure NumPy/Pillow Grad-CAM overlay & heatmap for `conv0`."""
        if not settings.enable_gradcam:
            return None, None, "Grad-CAM is disabled (ENABLE_GRADCAM=false)."
        if self._mode != "keras" or self._grad_model is None:
            return None, None, "Grad-CAM requires a .keras/.h5 BrainDetectionModel checkpoint."

        try:
            import tensorflow as tf  # noqa: PLC0415

            batch_tensor = tf.constant(batch, dtype=tf.float32)
            with tf.GradientTape() as tape:
                conv_outputs, predictions = self._grad_model(batch_tensor, training=False)
                if predictions.shape[1] == 1:
                    class_channel = predictions[:, 0]
                else:
                    pred_index = tf.argmax(predictions[0])
                    class_channel = predictions[:, pred_index]

            grads = tape.gradient(class_channel, conv_outputs)
            if grads is None:
                return None, None, "Gradient computation returned None for conv0."

            pooled_grads = tf.reduce_mean(grads, axis=(0, 1, 2))
            heatmap_tensor = tf.reduce_sum(conv_outputs[0] * pooled_grads, axis=-1)
            heatmap_tensor = tf.maximum(heatmap_tensor, 0.0)
            max_val = float(tf.reduce_max(heatmap_tensor))
            if max_val <= 1e-8:
                return None, None, "Grad-CAM produced a zero activation map for this image."

            heatmap_01 = (heatmap_tensor / max_val).numpy().astype(np.float32)
            orig_w, orig_h = original_rgb.size
            heatmap_u8 = np.uint8(np.clip(heatmap_01, 0.0, 1.0) * 255.0)
            heatmap_resized_img = Image.fromarray(heatmap_u8).resize(
                (orig_w, orig_h), Image.Resampling.BILINEAR
            )
            heatmap_resized_01 = np.asarray(heatmap_resized_img, dtype=np.float32) / 255.0
            heatmap_rgb = _apply_jet_colormap(heatmap_resized_01)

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
        if not self.is_loaded:
            raise ModelNotConfiguredError(
                self.module,
                "Brain MRI model is not loaded. Set BRAIN_MODEL_PATH to your trained "
                "brain_model artifact and restart the server.",
            )

        start = time.perf_counter()
        image = decode_image_bytes(raw_bytes)
        batch, original_rgb = self._preprocess(image)

        if self._mode == "saved_model":
            import tensorflow as tf  # noqa: PLC0415

            outputs = self._model(tf.constant(batch, dtype=tf.float32))
            tensor = next(iter(outputs.values())) if isinstance(outputs, dict) else outputs
            y_prob = np.asarray(tensor, dtype=np.float32)
        else:
            y_prob = np.asarray(self._model.predict(batch, verbose=0), dtype=np.float32)

        positive_label = settings.brain_positive_label
        if y_prob.ndim == 2 and y_prob.shape[1] == 1:
            prob_pos = float(np.clip(y_prob[0][0], 0.0, 1.0))
            prob_neg = 1.0 - prob_pos
            pred_index = 1 if prob_pos > 0.5 else 0
            predicted_label = positive_label if pred_index == 1 else "Normal"
            confidence = round((prob_pos if pred_index == 1 else prob_neg) * 100.0, 2)
            probabilities = {
                "Normal": round(prob_neg * 100.0, 2),
                positive_label: round(prob_pos * 100.0, 2),
            }
        elif y_prob.ndim == 2 and y_prob.shape[1] == 2:
            raw = y_prob[0]
            pred_index = int(np.argmax(raw))
            predicted_label = self.classes[pred_index]
            confidence = round(float(raw[pred_index]) * 100.0, 2)
            probabilities = {
                "Normal": round(float(raw[0]) * 100.0, 2),
                positive_label: round(float(raw[1]) * 100.0, 2),
            }
        else:
            raise ModelNotConfiguredError(
                self.module,
                f"Unexpected Brain MRI model output shape: {y_prob.shape}. Expected (1, 1) or (1, 2).",
            )

        gradcam_overlay, gradcam_heatmap, gradcam_error = self._compute_gradcam(batch, original_rgb)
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
            gradcam_layer=self._conv_layer_name if gradcam_overlay is not None else None,
            inference_ms=elapsed_ms,
        )
