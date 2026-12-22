# Google Colab Inference Worker Setup (Hybrid Architecture)

Keep your React frontend (`http://localhost:8080`) calling **only** your local FastAPI backend (`http://localhost:8000`).  
Colab tunnel URLs and `REMOTE_API_KEY` live **only** in `backend/.env` — never in frontend code.

```text
React (localhost:8080)=== /content ===
['.config', 'cloudflared', 'drive', 'sample_data']

=== Saved model files in /content ===

=== Saved model files in Google Drive ===
  └── Local FastAPI (localhost:8000) [verifies Supabase JWT]
        ├── CHEST_REMOTE_URL  ──▶ Colab Chest Worker (DenseNet121)
        ├── BRAIN_REMOTE_URL  ──▶ Colab Brain Worker (BrainDetectionModel)
        └── BONE_REMOTE_URL   ──▶ Colab Bone Worker  (PyTorch ResNet)
```

> **Note:** If you download `chest_model` and `cnn-parameters-improvement-03-0.91.keras` onto your PC, you can load them **directly** in `backend/.env` using `CHEST_MODEL_PATH` and `BRAIN_MODEL_PATH` (no Colab tunnel needed).

---

## Colab Cells (run inside each model's Colab notebook)

### Cell 1 — Install FastAPI server deps
```bash
!pip install -q fastapi uvicorn python-multipart pyngrok
```

### Cell 2 — Load the ACTUAL trained model & verify it
**Chest (`Copy_of_Covid.ipynb` — must be the trained Cell 32 model, NOT Cell 36):**
```python
from pathlib import Path
import numpy as np, tensorflow as tf
from PIL import Image

MODEL_PATH = Path("/content/drive/MyDrive/mediscan/chest_model.keras")  # update to real Drive path
assert MODEL_PATH.exists(), f"Missing trained model: {MODEL_PATH}"
chest_model = tf.keras.models.load_model(str(MODEL_PATH), compile=False)
print("Loaded chest model output shape:", chest_model.output_shape)
assert chest_model.output_shape[-1] == 3, "Expected 3 classes: COVID-19, Normal, Viral Pneumonia"
CLASS_NAMES = ["COVID-19", "Normal", "Viral Pneumonia"]
```

**Brain (`Copy_of_Brain_Tumor_Detection.ipynb`):**
```python
from pathlib import Path
import numpy as np, tensorflow as tf
from PIL import Image

MODEL_PATH = Path("/content/drive/MyDrive/mediscan/cnn-parameters-improvement-03-0.91.keras")
assert MODEL_PATH.exists(), f"Missing trained model: {MODEL_PATH}"
brain_model = tf.keras.models.load_model(str(MODEL_PATH), compile=False)
print("Loaded brain model output shape:", brain_model.output_shape)
```

**Bone (`Copy_of_fracture.ipynb`):**
> First train the intended classifier cleanly and save it with `torch.save(model.state_dict(), "/content/drive/MyDrive/mediscan/bone_model.pt")`. Do **not** use the untrained Cell 8/14 `resnet50` or mix the 4-class Cell 11 output with the 10-class `data.yaml`.

### Cell 3 — Create authenticated prediction endpoint (`X-API-Key`)
```python
import io, os, time
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from google.colab import userdata

worker = FastAPI()
API_KEY = userdata.get("REMOTE_API_KEY")  # same value as backend/.env REMOTE_API_KEY

def check_key(x_api_key: str | None):
    if API_KEY and x_api_key != API_KEY:
        raise HTTPException(status_code=401, detail="Invalid worker API key")

@worker.get("/health")
def health(x_api_key: str | None = Header(default=None)):
    check_key(x_api_key)
    return {"status": "ok", "loaded": True}

@worker.post("/predict/chest")
async def predict_chest(file: UploadFile = File(...), x_api_key: str | None = Header(default=None)):
    check_key(x_api_key)
    t0 = time.perf_counter()
    img = Image.open(io.BytesIO(await file.read())).convert("RGB").resize((224, 224))
    batch = np.expand_dims(np.asarray(img, dtype=np.float32) / 255.0, axis=0)
    probs = chest_model.predict(batch, verbose=0)[0]
    idx = int(np.argmax(probs))
    return {
        "success": True,
        "data": {
            "model": "chest",
            "model_version": "v1.0",
            "prediction": CLASS_NAMES[idx],
            "confidence": round(float(probs[idx]) * 100, 2),
            "probabilities": {c: round(float(probs[i]) * 100, 2) for i, c in enumerate(CLASS_NAMES)},
            "detections": [],
            "inference_ms": int((time.perf_counter() - t0) * 1000),
        },
    }
```

### Cell 4 — Start Uvicorn
```python
import threading, uvicorn
threading.Thread(
    target=lambda: uvicorn.run(worker, host="0.0.0.0", port=8001, log_level="info"),
    daemon=True,
).start()
```

### Cell 5 — Start HTTPS tunnel (`cloudflared` or `pyngrok`)
```python
from pyngrok import ngrok
from google.colab import userdata
ngrok.set_auth_token(userdata.get("NGROK_AUTHTOKEN"))
tunnel_url = ngrok.connect(8001, "http").public_url
print("Put this in LOCAL backend/.env as CHEST_REMOTE_URL:", tunnel_url)
```

### Cell 6 — Test a real prediction against the running tunnel
```python
import requests
with open("/content/data/val/Normal/Normal-10004.png", "rb") as f:
    r = requests.post(
        f"{tunnel_url}/predict/chest",
        headers={"X-API-Key": API_KEY},
        files={"file": ("test.png", f, "image/png")},
        timeout=30,
    )
print(r.status_code, r.json())
```

---

## Local `backend/.env` wiring
```env
SUPABASE_URL="https://uifvyrmkausvoqmucpcr.supabase.co"
SUPABASE_PUBLISHABLE_KEY="your-publishable-key"
ALLOWED_ORIGINS="http://localhost:8080"
REMOTE_API_KEY="same-secret-as-colab"

CHEST_REMOTE_URL="https://<chest-tunnel-url>"
BRAIN_REMOTE_URL="https://<brain-tunnel-url>"
BONE_REMOTE_URL=""
```

Then restart local FastAPI (`uvicorn main:app --host 0.0.0.0 --port 8000 --reload`) and verify `http://localhost:8000/health`.
