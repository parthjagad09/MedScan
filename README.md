# MediScan AI

AI-assisted medical image diagnosis platform for **Chest X-ray**, **Brain MRI**, and **Bone X-ray** screening with **Grad-CAM explainability**, **Supabase authentication & private storage**, **patient scan history**, **dashboard analytics**, and **downloadable PDF diagnostic reports**.

> **Disclaimer:** MediScan AI is built for research and decision-support purposes only. It is **not** a medical device or a clinical diagnosis. All AI-generated outputs must be reviewed by a qualified clinician.

---

## Key Features

- **Three AI Diagnosis Modules**
  - **Chest X-ray (`DenseNet121`, TensorFlow/Keras):** Classifies `COVID-19`, `Normal`, and `Viral Pneumonia`.
  - **Brain MRI (`BrainDetectionModel CNN`, TensorFlow/Keras):** Binary classification for `Normal` vs `Tumor`.
  - **Bone X-ray (`ResNet18`, PyTorch):** Multi-class fracture classification across 10 classes (`Comminuted`, `Greenstick`, `Healthy`, `Linear`, `Oblique Displaced`, `Oblique`, `Segmental`, `Spiral`, `Transverse Displaced`, `Transverse`).
- **Grad-CAM Explainability:** Generates both a standalone normalized heatmap and an overlay on the original uploaded image dimensions using pure NumPy + Pillow (no OpenCV required).
- **Secure Authentication & Protected Routes:** Direct Supabase Auth with **Google OAuth** (`/auth/callback`), email/password sign-up, sign-in, forgot/reset password, and session persistence. All patient/scan pages live under `/_authenticated/`.
- **Private Storage & Row Level Security (RLS):** Original scans, Grad-CAM heatmaps, overlays, and reports are stored in private Supabase Storage buckets scoped per user (`<user_id>/...`), with RLS enabled on all database tables.
- **Scan Lifecycle Tracking:** Uploads image as `pending` → transitions to `processing` during inference → saves prediction & linked `diagnoses` record as `completed` (or records error as `failed`).
- **Dashboard & History:** Real-time statistics via Postgres RPC (`get_scan_stats`), module breakdown charts, searchable/paginated patient history, and PDF report generation (`jsPDF`).

---

## Architecture

```text
React + TypeScript + TanStack Start (http://localhost:8080)
  ├── Supabase Auth / Postgres (RLS) / Private Storage
  └── Authorization: Bearer <Supabase JWT>
        ▼
FastAPI Inference Backend (http://localhost:8000)
  ├── Verifies JWT against Supabase Auth (/auth/v1/user)
  ├── /predict/chest  ──▶ DenseNet121 (chest_model.keras)      + Grad-CAM (conv5_block16_concat)
  ├── /predict/brain  ──▶ BrainDetectionModel (brain_model.keras) + Grad-CAM (conv0)
  └── /predict/bone   ──▶ ResNet18 (bone_model.pth)            + Grad-CAM (layer4[-1].conv2)
```

*(Optionally, any model can also be routed to an authenticated Google Colab inference worker via backend-only `*_REMOTE_URL` env vars — see [`backend/COLAB_SETUP.md`](backend/COLAB_SETUP.md).)*

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, TanStack Start, TanStack Router, TanStack Query, Tailwind CSS v4, Radix UI, Recharts, jsPDF, Vite |
| **Backend API** | FastAPI, Uvicorn, Pydantic, HTTPX, Pillow, NumPy, Python 3.12+ |
| **ML Frameworks** | TensorFlow / Keras 3 (Chest & Brain), PyTorch / torchvision (Bone) |
| **Auth / DB / Storage** | Supabase (Google OAuth, Email Auth, PostgreSQL with RLS, Private Storage Buckets) |
| **Package Manager** | Bun (frontend), pip (backend) |

---

## Project Structure

```text
MedScan/
├── src/
│   ├── components/mediscan/      # Sidebar, diagnosis workspace, charts, logo, UI helpers
│   ├── components/ui/            # Reusable Radix/shadcn UI primitives
│   ├── integrations/supabase/    # Supabase browser/server clients & generated DB types
│   ├── lib/                      # api.ts, auth.ts, scans.ts, modules.ts, image.ts, report.ts
│   ├── routes/                   # Public routes (/, /auth, /auth/callback, /reset-password)
│   │   └── _authenticated/       # Protected routes (/dashboard, /chest, /brain, /bone, /history, /results/:scanId)
│   └── test/                     # Vitest unit & routing tests
├── backend/
│   ├── main.py                   # FastAPI app, CORS, health, models & prediction routes
│   ├── auth.py                   # Supabase Bearer JWT verification
│   ├── config.py                 # Environment configuration (loads backend/.env & root .env)
│   ├── schemas.py                # Pydantic request/response schemas
│   ├── models/                   # chest.py, brain.py, bone.py, base.py, __init__.py
│   ├── tests/                    # Backend unittest suite
│   ├── saved_models/             # Local model weights (gitignored)
│   ├── requirements.txt          # Backend Python dependencies
│   ├── .env.example              # Backend environment template
│   ├── COLAB_SETUP.md            # Hybrid Google Colab worker setup guide
│   └── MODEL_INTEGRATION_REPORT.md
├── supabase/
│   ├── config.toml
│   └── migrations/               # SQL schema, RLS policies, RPC & private storage buckets
├── .env.example                  # Frontend environment template
└── package.json
```

---

## Prerequisites

- [Bun](https://bun.sh/) (for frontend dev/build/tests)
- Python 3.12+ and `pip` (for FastAPI backend)
- A [Supabase](https://supabase.com/) project with Google OAuth configured
- Trained model files placed in `backend/saved_models/` (excluded from Git via `.gitignore`):
  - `chest_model.keras`
  - `brain_model.keras`
  - `bone_model.pth`

---

## Setup & Installation

### 1. Clone the repository

```bash
git clone https://github.com/parthjagad09/MedScan.git
cd MedScan
```

### 2. Configure Supabase

1. Run [`supabase/migrations/20261222000000_mediscan_schema.sql`](supabase/migrations/20261222000000_mediscan_schema.sql) in your Supabase **SQL Editor** to create:
   - Tables with RLS enabled: `profiles`, `patients`, `scans`, `diagnoses`, `reports`
   - RPC function: `get_scan_stats(p_tz text)`
   - Private Storage buckets: `scans`, `reports`, `avatars`
2. Under **Authentication → URL Configuration**, add:
   - `http://localhost:8080/auth/callback`
   - `http://localhost:8080/reset-password`
3. Under **Authentication → Sign In / Providers → Google**, enable Google and configure your Google Cloud OAuth Client ID & Secret with authorized redirect URI:
   - `https://<your-project-ref>.supabase.co/auth/v1/callback`

### 3. Configure environment variables

**Frontend (`.env`):**
```bash
cp .env.example .env
```
Fill in your Supabase values and backend URL:
```env
SUPABASE_PROJECT_ID="your-supabase-project-ref"
SUPABASE_URL="https://your-supabase-project-ref.supabase.co"
SUPABASE_PUBLISHABLE_KEY="your-supabase-publishable-key"

VITE_SUPABASE_PROJECT_ID="your-supabase-project-ref"
VITE_SUPABASE_URL="https://your-supabase-project-ref.supabase.co"
VITE_SUPABASE_PUBLISHABLE_KEY="your-supabase-publishable-key"

VITE_API_BASE_URL="http://localhost:8000"
VITE_API_SEND_AUTH="true"
```

**Backend (`backend/.env`):**
```bash
cp backend/.env.example backend/.env
```
Set your Supabase URL, publishable key, CORS origin, and model paths:
```env
SUPABASE_URL="https://your-supabase-project-ref.supabase.co"
SUPABASE_PUBLISHABLE_KEY="your-supabase-publishable-key"
ALLOWED_ORIGINS="http://localhost:8080"
ENABLE_GRADCAM="true"

CHEST_MODEL_PATH="backend/saved_models/chest_model.keras"
BRAIN_MODEL_PATH="backend/saved_models/brain_model.keras"
BONE_MODEL_PATH="backend/saved_models/bone_model.pth"
BONE_ARCH="resnet18"
```

> **Security:** Never commit `.env` or `backend/.env`, and never expose `SUPABASE_SERVICE_ROLE_KEY` in frontend code.

### 4. Install dependencies

**Frontend:**
```bash
bun install --frozen-lockfile
```

**Backend:**
```bash
cd backend
pip install -r requirements.txt
pip install tensorflow keras
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
```

---

## Running Locally

Start both servers in separate terminals:

**Terminal 1 — FastAPI Backend (`http://localhost:8000`):**
```bash
cd backend
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

**Terminal 2 — React Frontend (`http://localhost:8080`):**
```bash
bun run dev
```

Open `http://localhost:8080`, sign in with Google or email/password, and navigate to **Chest X-ray**, **Brain MRI**, or **Bone X-ray**.

---

## Backend API Endpoints

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Service info and loaded model summary |
| `GET` | `/health` | Public | Overall status (`ok`, `partial`, `degraded_*`) and per-model status (`loaded`, `configured_unavailable`, `not_configured`) |
| `GET` | `/models` | Public | Model metadata, architectures, status, and class labels |
| `POST` | `/predict/chest` | Bearer JWT | Chest X-ray inference (`multipart/form-data`, field `file`) + Grad-CAM |
| `POST` | `/predict/brain` | Bearer JWT | Brain MRI inference (`multipart/form-data`, field `file`) + Grad-CAM |
| `POST` | `/predict/bone` | Bearer JWT | Bone X-ray inference (`multipart/form-data`, field `file`) + Grad-CAM |

### Example Prediction Response

```json
{
  "success": true,
  "data": {
    "model": "chest",
    "model_version": "v1.0",
    "prediction": "COVID-19",
    "confidence": 99.97,
    "probabilities": {
      "COVID-19": 99.97,
      "Normal": 0.0,
      "Viral Pneumonia": 0.02
    },
    "detections": [],
    "gradcam": "data:image/png;base64,...",
    "gradcam_heatmap": "data:image/png;base64,...",
    "gradcam_available": true,
    "gradcam_error": null,
    "gradcam_layer": "conv5_block16_concat",
    "inference_ms": 3500
  }
}
```

---

## Testing & Verification

```bash
# Frontend TypeScript check
bun x tsc --noEmit

# Frontend unit & routing tests
bun run test

# Production build
bun run build

# Backend unit tests
python -m unittest discover -s backend/tests -v
```

---

## License

For educational and research purposes. Model weights are excluded from version control and must be supplied locally or via your own Google Colab runtime.
