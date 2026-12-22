# MediScan AI — Model Integration & Verification Report

This report documents the exact findings from inspecting all three uploaded Google Colab notebooks (verified byte-for-byte via SHA-256) prior to integration.

| Model | Training verified | Checkpoint available | Preprocessing identified | Prediction verified |
| --- | --- | --- | --- | --- |
| **Chest** (`Copy_of_Covid.ipynb`) | **Yes** (Cell 32, 91.19% val acc — *but Cell 41 exported the untrained Cell 36 model*) | **No** (no `.keras`/`.h5`/`saved_model.pb`/`.zip` uploaded or on disk) | **Yes** | **No** (blocked on missing trained artifact) |
| **Brain** (`Copy_of_Brain_Tumor_Detection.ipynb`) | **Yes** (Cells 24–28; Cell 33 loaded `cnn-parameters-improvement-03-0.91.keras`, 89.68% test acc, F1 0.8968) | **No** (no `.keras`/`saved_model.pb`/`.zip` uploaded or on disk) | **Yes** | **No** (blocked on missing trained artifact) |
| **Bone** (`Copy_of_fracture.ipynb`) | **No** (Cell 8 `resnet50` never trained — 1.6% test acc; Cell 11 `resnet18` trained on `ImageFolder(root=base_path)` with 4 classes instead of 10) | **No** (notebook never calls `torch.save`) | **Yes** | **No** (blocked on missing valid trained checkpoint & class-mapping mismatch) |

> **Strict compliance:** No dummy models, random weights, or fake predictions have been introduced. Real inference has **not** been claimed or executed for any model because no trained weight files exist in this workspace or on this machine.

---

## 1. Chest X-ray — `Copy_of_Covid.ipynb`

- **SHA-256:** `82A4133C24F8C54CA0BACF858DE0673435DEC05DD9697632741E062C0C745763` (`1,328,185` bytes, 54 cells)
- **Framework & versions (Cell 0):** TensorFlow `2.19.0`, Keras `3.10.0`, scikit-learn `1.6.1`, OpenCV `4.12.0.88`
- **Model variable name:** `model` (and `base_model` = `DenseNet121`)
- **Three different model definitions appear in the notebook:**
  1. Cells 5–8: `Sequential([DenseNet121, GAP2D, Dense(3, softmax)])` — trained 10 + 5 epochs (90.73% val acc).
  2. Cells 15–25: `Model(inputs, Dense(2, softmax))` — **2 classes only**, wrong head size for 3-class task.
  3. Cells 28–34: `Sequential([DenseNet121, GAP2D, Dense(128, relu), Dropout(0.3), Dense(3, softmax)])` — **trained 10 + 5 epochs**:
     - Epoch 5 fine-tuning (Cell 32): `accuracy: 0.9069`, `val_accuracy: 0.9119`, `val_loss: 0.2280`
     - Cell 34 classification report (3,032 val images): COVID F1 `0.83`, Normal F1 `0.94`, Viral Pneumonia F1 `0.91`, overall accuracy **`0.91`**
  4. **WARNING — Cell 36–41:** Cell 36 re-instantiates a **brand-new untrained** `DenseNet121` Functional model (`Dense(128, relu)` → `Dropout(0.3)` → `Dense(3, softmax)`), compiles it in Cell 37, **never calls `model.fit(...)`**, and exports it in Cell 41 (`model.export("/content/chest_model")`).
     - In addition, Cell 49 started retraining a fresh model and was stopped with `KeyboardInterrupt` at epoch 1 batch 237/378.
- **Referenced artifact locations:**
  - `/content/chest_model` (SavedModel, zipped to `chest_model.zip` in Cell 42)
  - `/content/chest_metadata.json` (Cell 43 wrote `labels: ["COVID", "NORMAL", "PNEUMONIA"]`)
- **Input & preprocessing (Cells 4, 18, 24, 33, 39):**
  - Dimensions: `(224, 224)`
  - Color format: RGB (3 channels)
  - Normalization: `rescale=1./255` (float32 in `[0, 1]`)
  - Extra augmentation (training only): rotation 15°, width/height shift 0.1, zoom 0.1, horizontal flip
- **Exact class index mapping (`train_gen.class_indices`, Cells 27 & 46):**
  - `0`: `COVID` (mapped to `COVID-19` in default display list)
  - `1`: `Normal`
  - `2`: `Viral Pneumonia`
- **Grad-CAM (Cells 35, 38):** Last conv layer `conv5_block16_concat`
- **Recovery action required:** Confirm that your saved `chest_model` (or `.keras`/`.h5`) file in Google Drive was saved from the **trained** Cell 32 model (not Cell 36). Save/export it with `model.save("chest_model.keras")` so Grad-CAM works too.

---

## 2. Brain MRI — `Copy_of_Brain_Tumor_Detection.ipynb`

- **SHA-256:** `920DDF27B4391F07F48F12E6143445C02D0056E89E57EFF8D795AE89A2C34B6B` (`6,446,997` bytes, 79 cells)
- **Framework:** TensorFlow / Keras 3 (Colab Python 3.12), OpenCV, `imutils`, scikit-learn
- **Model architecture (`BrainDetectionModel`, Cell 17):**
  - `Input((240, 240, 3))` → `ZeroPadding2D((2, 2))` → `Conv2D(32, (7, 7), strides=(1, 1), name='conv0')` → `BatchNormalization(axis=3, name='bn0')` → `Activation('relu')` → `MaxPooling2D((4, 4), name='max_pool0')` → `MaxPooling2D((4, 4), name='max_pool1')` → `Flatten()` → `Dense(1, activation='sigmoid', name='fc')`
  - Total params: `11,137` (`11,073` trainable, `64` non-trainable)
- **Model variable names:** `model` (training), `best_model` (loaded checkpoint evaluation & inference)
- **Training & evaluation verified:**
  - Dataset: 2,065 augmented images (`1,445` train / `310` val / `310` test; 52.54% positive / 47.46% negative)
  - Best checkpoint referenced in Cells 33, 45, 49, 56, 60, 66: `/content/cnn-parameters-improvement-03-0.91.keras`
  - Cell 35–36 test evaluation: `Test Loss: 0.2716`, `Test Accuracy: 0.8968`
  - Cell 38 test weighted F1: `0.8968`
  - Cell 40 val weighted F1: `0.9130`
- **Referenced artifact locations:**
  - `/content/cnn-parameters-improvement-03-0.91.keras` (best full Keras checkpoint)
  - `/content/brain_model` (SavedModel exported in Cell 61, zipped as `brain_model.zip` in Cell 63)
  - `/content/brain_model.keras` & `/content/brain_model_local.keras` (wrapped with `TFSMLayer` in Cells 71, 73, 78)
- **Input & preprocessing:**
  - Dimensions: `(240, 240)`
  - Color format: RGB (3 channels)
  - Normalization: `/ 255.0` (float32 in `[0, 1]`)
  - **Training vs inference nuance:** `load_data()` (Cell 6) applied `crop_brain_contour()` + `cv2.resize(..., INTER_CUBIC)` + `/ 255.0`. All inference cells (45, 49, 56, 60, 66, 67) used `image.load_img(target_size=(240, 240))` + `img_to_array` + `/ 255.0` without contour cropping. `backend/models/brain.py` supports both via `BRAIN_CROP_CONTOUR=false` (default) / `true`.
- **Exact prediction logic & threshold (Cells 46, 49, 60):**
  - Output shape `(1, 1)` sigmoid probability `p = float(y_prob[0][0])`
  - `p > 0.5` → class `1` (`Tumor` in MediScan UI; notebook printed `Abnormal`; configurable via `BRAIN_POSITIVE_LABEL`)
  - `p <= 0.5` → class `0` (`Normal`)
- **Grad-CAM (Cells 49, 56, 60):** Last conv layer `conv0` (available on `.keras` functional checkpoint; skipped automatically for `TFSMLayer` / SavedModel).
- **Recovery action required:** Download or mount `cnn-parameters-improvement-03-0.91.keras` (preferred for Grad-CAM) or `brain_model.zip`, then set `BRAIN_MODEL_PATH` (or run it in Colab and set `BRAIN_REMOTE_URL`).

---

## 3. Bone Fracture — `Copy_of_fracture.ipynb`

- **SHA-256:** `8898F858BA70190367AC7CC69C8FB03CF5094F1F6A4F7A4D437BA486F543E5CB` (`1,619,239` bytes, 15 cells)
- **Framework & versions (Cell 2):** PyTorch `2.8.0+cu126`, torchvision `0.23.0+cu126`, PyYAML `6.0.3`
- **Model variable name:** `model` (overwritten across cells)
- **Critical findings — why this model is NOT ready for production inference:**
  1. **No saved checkpoint anywhere:** The notebook never calls `torch.save(...)`.
  2. **Cell 8 (`resnet50`, 10 classes):** Loaded ImageNet `ResNet50`, replaced `model.fc` with `nn.Linear(in_features, 10)`, **never ran a training loop**, and evaluated random head weights in Cell 9:
     - Accuracy: **`1.6%` (`0.016` recall / `0.020` micro F1 across 64 test images)**
  3. **Cell 11 (`resnet18`, 4 classes):** Loaded dataset with `datasets.ImageFolder(root="/content/drive/MyDrive/Bone Fractures Detection/")`, which produced **`num_classes = 4`** (likely treating subfolders such as `train/`, `valid/`, `test/`, etc. as classes rather than the 10 fracture types in `data.yaml`). Trained 5 epochs per split (88.31% test acc on 80/10/10 split), but never saved weights.
  4. **Cell 13 mismatch:** Confirmed `⚠️ Mismatch detected: 10 labels vs 4 outputs` when applying the 10-class `data.yaml` list to the 4-output `resnet18`.
  5. **Cell 14 (`resnet50`, 10 classes):** Re-instantiated an **untrained** `resnet50` for Grad-CAM demo with a different hardcoded 10-label list (`["Normal", "Transverse Fracture", ...]`).
- **Dataset class mapping (`data.yaml` output, Cell 4):**
  - `['Comminuted', 'Greenstick', 'Healthy', 'Linear', 'Oblique Displaced', 'Oblique', 'Segmental', 'Spiral', 'Transverse Displaced', 'Transverse']`
- **Input & preprocessing (Cells 7, 13, 14):**
  - Dimensions: `(224, 224)`
  - Color format: RGB (`Image.open(...).convert('RGB')`)
  - Transforms: `Resize((224, 224))` → `ToTensor()` → `Normalize(mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225])`
- **Recovery action required:** Do **not** use the Cell 8/14 untrained ResNet50 or map the Cell 11 4-class model onto the 10-class YAML. Train the intended classifier cleanly on the labeled fracture classes, save it with `torch.save(model.state_dict(), "bone_model.pt")`, and configure `BONE_MODEL_PATH`, `BONE_ARCH`, and exact `BONE_CLASSES` order (or expose it via `BONE_REMOTE_URL`).

---

## 4. Deployment Architecture

```text
React + TypeScript (localhost:8080)
  │  Authorization: Bearer <Supabase JWT>
  ▼
Local FastAPI Backend (localhost:8000)  [Supabase Auth verified here]
  ├── /predict/chest  ──▶ local CHEST_MODEL_PATH  OR  CHEST_REMOTE_URL (Colab)
  ├── /predict/brain  ──▶ local BRAIN_MODEL_PATH  OR  BRAIN_REMOTE_URL (Colab)
  └── /predict/bone   ──▶ local BONE_MODEL_PATH   OR  BONE_REMOTE_URL  (Colab)
```

- Frontend **never** sees Colab tunnel URLs, model credentials, or service-role keys.
- FastAPI verifies the user's Supabase JWT on every `/predict/*` call.
- `/health` and `/models` report three explicit states:
  - `loaded` — real local model weights loaded in memory
  - `configured_unavailable` — local path missing/failed OR remote Colab URL configured but unreachable
  - `not_configured` — neither `*_MODEL_PATH` nor `*_REMOTE_URL` is set
