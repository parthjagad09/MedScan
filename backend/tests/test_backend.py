"""Comprehensive backend test suite for MediScan AI FastAPI server.

Uses Python's built-in `unittest` + `fastapi.testclient.TestClient`.
Tests NEVER fabricate predictions or bypass authentication.
Run from repo root:
    python -m unittest discover -s backend/tests -v
"""

from __future__ import annotations

import io
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import auth  # noqa: E402
import main  # noqa: E402
from models import MODEL_REGISTRY  # noqa: E402


def _make_png_bytes(width: int = 64, height: int = 64) -> bytes:
    img = Image.fromarray(np.zeros((height, width, 3), dtype=np.uint8), mode="RGB")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


class BackendIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(main.app)
        main.app.dependency_overrides.clear()

    def tearDown(self) -> None:
        main.app.dependency_overrides.clear()

    def _mock_verified_user(self) -> None:
        async def _fake_user() -> auth.AuthenticatedUser:
            return auth.AuthenticatedUser(
                id="00000000-0000-0000-0000-000000000001",
                email="test@example.com",
                access_token="header.payload.signature",
            )

        main.app.dependency_overrides[auth.require_supabase_user] = _fake_user

    def test_root_and_health_status_when_unconfigured(self) -> None:
        with patch.object(main, "_get_remote_url", return_value=""):
            root_resp = self.client.get("/")
            health_resp = self.client.get("/health")
            self.assertEqual(root_resp.status_code, 200)
            self.assertEqual(health_resp.status_code, 200)
            data = health_resp.json()
            self.assertEqual(data["status"], "degraded_models_not_loaded")
            for module in ("chest", "brain", "bone"):
                info = data["models"][module]
                self.assertEqual(info["status"], "not_configured")
                self.assertFalse(info["loaded"])
                self.assertFalse(info["configured"])

    def test_models_endpoint_exposes_accurate_metadata(self) -> None:
        with patch.object(main, "_get_remote_url", return_value=""):
            resp = self.client.get("/models")
            self.assertEqual(resp.status_code, 200)
            models = {m["id"]: m for m in resp.json()["models"]}
            self.assertEqual(set(models.keys()), {"chest", "brain", "bone"})
            self.assertEqual(models["chest"]["classes"], ["COVID-19", "Normal", "Viral Pneumonia"])
            self.assertEqual(models["brain"]["classes"][0], "Normal")
            self.assertEqual(len(models["bone"]["classes"]), 10)
            self.assertIn("DenseNet121", models["chest"]["architecture"])

    def test_health_distinguishes_configured_unavailable_remote(self) -> None:
        def _fake_remote(module: str) -> str:
            return "https://example-colab.invalid" if module == "chest" else ""

        with (
            patch.object(main, "_get_remote_url", side_effect=_fake_remote),
            patch.object(main, "_check_remote_health", new=AsyncMock(return_value=False)),
        ):
            resp = self.client.get("/health")
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["status"], "degraded_models_unavailable")
            self.assertEqual(data["models"]["chest"]["status"], "configured_unavailable")
            self.assertEqual(data["models"]["chest"]["mode"], "remote")
            self.assertTrue(data["models"]["chest"]["configured"])
            self.assertFalse(data["models"]["chest"]["loaded"])
            self.assertEqual(data["models"]["brain"]["status"], "not_configured")

    def test_predict_requires_bearer_token(self) -> None:
        for module in ("chest", "brain", "bone"):
            resp = self.client.post(
                f"/predict/{module}",
                files={"file": ("scan.png", _make_png_bytes(), "image/png")},
            )
            self.assertIn(resp.status_code, (401, 503))

    def test_predict_rejects_malformed_token(self) -> None:
        resp = self.client.post(
            "/predict/chest",
            headers={"Authorization": "Bearer not-a-jwt"},
            files={"file": ("scan.png", _make_png_bytes(), "image/png")},
        )
        self.assertIn(resp.status_code, (401, 503))

    def test_predict_rejects_non_image_upload(self) -> None:
        self._mock_verified_user()
        resp = self.client.post(
            "/predict/chest",
            files={"file": ("notes.txt", b"hello", "text/plain")},
        )
        self.assertEqual(resp.status_code, 400)

    def test_predict_rejects_empty_file(self) -> None:
        self._mock_verified_user()
        resp = self.client.post(
            "/predict/brain",
            files={"file": ("empty.png", b"", "image/png")},
        )
        self.assertEqual(resp.status_code, 400)

    def test_predict_returns_503_when_models_not_configured(self) -> None:
        self._mock_verified_user()
        with patch.object(main, "_get_remote_url", return_value=""):
            for module in ("chest", "brain", "bone"):
                resp = self.client.post(
                    f"/predict/{module}",
                    files={"file": ("scan.png", _make_png_bytes(), "image/png")},
                )
                self.assertEqual(resp.status_code, 503)
                body = resp.json()
                self.assertFalse(body["success"])
                self.assertEqual(body["code"], "MODEL_NOT_CONFIGURED")

    def test_predict_returns_503_when_remote_service_unavailable(self) -> None:
        self._mock_verified_user()
        with patch.object(main, "_get_remote_url", return_value="http://127.0.0.1:9"):
            resp = self.client.post(
                "/predict/chest",
                files={"file": ("scan.png", _make_png_bytes(), "image/png")},
            )
            self.assertEqual(resp.status_code, 503)
            body = resp.json()
            self.assertFalse(body["success"])
            self.assertEqual(body["code"], "MODEL_SERVICE_UNAVAILABLE")

    def test_preprocessing_shapes_and_normalization(self) -> None:
        sample = Image.fromarray(np.full((300, 300, 3), 255, dtype=np.uint8), mode="RGB")

        chest_batch, _ = MODEL_REGISTRY["chest"]._preprocess(sample)  # noqa: SLF001
        self.assertEqual(chest_batch.shape, (1, 224, 224, 3))
        self.assertAlmostEqual(float(chest_batch.max()), 1.0, places=5)
        self.assertAlmostEqual(float(chest_batch.min()), 1.0, places=5)

        brain_batch, _ = MODEL_REGISTRY["brain"]._preprocess(sample)  # noqa: SLF001
        self.assertEqual(brain_batch.shape, (1, 240, 240, 3))
        self.assertAlmostEqual(float(brain_batch.max()), 1.0, places=5)
        self.assertAlmostEqual(float(brain_batch.min()), 1.0, places=5)


if __name__ == "__main__":
    unittest.main()
