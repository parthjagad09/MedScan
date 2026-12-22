-- MediScan AI — Complete Supabase Schema, RLS Policies, RPC & Private Storage Buckets
-- Safe to run on a fresh Supabase project or on top of an existing `public.scans` table.
-- Apply via Supabase Dashboard -> SQL Editor (or `supabase db push`).

-- ---------------------------------------------------------------------------
-- 1. Extensions & shared trigger helpers
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

-- User profiles (1:1 with auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  avatar_url text,
  role text NOT NULL DEFAULT 'clinician' CHECK (role IN ('clinician', 'radiologist', 'admin')),
  specialty text,
  institution text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Patients managed by a signed-in clinician
CREATE TABLE IF NOT EXISTS public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  mrn text,
  full_name text NOT NULL,
  date_of_birth date,
  sex text CHECK (sex IN ('female', 'male', 'other', 'unknown')),
  contact_email text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS patients_user_created_idx
  ON public.patients (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS patients_user_mrn_unique_idx
  ON public.patients (user_id, mrn)
  WHERE mrn IS NOT NULL AND btrim(mrn) <> '';

-- Scans (matches existing frontend src/lib/scans.ts contract + optional patient/workflow fields)
CREATE TABLE IF NOT EXISTS public.scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  module text NOT NULL CHECK (module IN ('chest', 'brain', 'bone')),
  patient text NOT NULL DEFAULT '',
  file_name text NOT NULL,
  prediction text NOT NULL,
  confidence double precision NOT NULL,
  probabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  detections jsonb NOT NULL DEFAULT '[]'::jsonb,
  image_path text NOT NULL,
  image_width integer NOT NULL,
  image_height integer NOT NULL,
  gradcam_path text,
  gradcam_url text,
  status text NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  model_version text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Backfill new columns safely if `public.scans` already existed from an earlier migration
ALTER TABLE public.scans
  ADD COLUMN IF NOT EXISTS patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'completed'
    CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS model_version text,
  ADD COLUMN IF NOT EXISTS notes text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS scans_user_created_idx
  ON public.scans (user_id, created_at DESC, id);
CREATE INDEX IF NOT EXISTS scans_patient_id_idx
  ON public.scans (patient_id)
  WHERE patient_id IS NOT NULL;

-- Diagnoses (normalized AI inference runs & clinician review records linked to scans)
CREATE TABLE IF NOT EXISTS public.diagnoses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  scan_id uuid NOT NULL REFERENCES public.scans(id) ON DELETE CASCADE,
  module text NOT NULL CHECK (module IN ('chest', 'brain', 'bone')),
  model_name text NOT NULL,
  model_version text,
  prediction text NOT NULL,
  confidence double precision NOT NULL CHECK (confidence >= 0 AND confidence <= 100),
  probabilities jsonb NOT NULL DEFAULT '{}'::jsonb,
  detections jsonb NOT NULL DEFAULT '[]'::jsonb,
  gradcam_path text,
  gradcam_url text,
  inference_ms integer CHECK (inference_ms IS NULL OR inference_ms >= 0),
  raw_response jsonb,
  reviewed_status text NOT NULL DEFAULT 'unreviewed'
    CHECK (reviewed_status IN ('unreviewed', 'confirmed', 'overridden')),
  clinician_notes text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS diagnoses_user_created_idx
  ON public.diagnoses (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS diagnoses_scan_id_idx
  ON public.diagnoses (scan_id);

-- Reports (generated diagnostic PDF metadata pointing to the private `reports` bucket)
CREATE TABLE IF NOT EXISTS public.reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  scan_id uuid NOT NULL REFERENCES public.scans(id) ON DELETE CASCADE,
  diagnosis_id uuid REFERENCES public.diagnoses(id) ON DELETE SET NULL,
  patient_id uuid REFERENCES public.patients(id) ON DELETE SET NULL,
  title text NOT NULL,
  file_name text NOT NULL,
  storage_path text,
  summary text,
  mime_type text NOT NULL DEFAULT 'application/pdf',
  file_size_bytes bigint CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reports_user_created_idx
  ON public.reports (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS reports_scan_id_idx
  ON public.reports (scan_id);
CREATE INDEX IF NOT EXISTS reports_diagnosis_id_idx
  ON public.reports (diagnosis_id)
  WHERE diagnosis_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS reports_patient_id_idx
  ON public.reports (patient_id)
  WHERE patient_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Triggers (updated_at + auto-create profile on signup / OAuth)
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS patients_set_updated_at ON public.patients;
CREATE TRIGGER patients_set_updated_at
  BEFORE UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS scans_set_updated_at ON public.scans;
CREATE TRIGGER scans_set_updated_at
  BEFORE UPDATE ON public.scans
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS diagnoses_set_updated_at ON public.diagnoses;
CREATE TRIGGER diagnoses_set_updated_at
  BEFORE UPDATE ON public.diagnoses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS reports_set_updated_at ON public.reports;
CREATE TRIGGER reports_set_updated_at
  BEFORE UPDATE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
      NULLIF(btrim(NEW.raw_user_meta_data ->> 'name'), '')
    ),
    COALESCE(
      NULLIF(btrim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
      NULLIF(btrim(NEW.raw_user_meta_data ->> 'picture'), '')
    )
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(public.profiles.full_name, EXCLUDED.full_name),
    avatar_url = COALESCE(public.profiles.avatar_url, EXCLUDED.avatar_url);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill profiles for any users who signed up before this migration ran
INSERT INTO public.profiles (id, email, full_name, avatar_url)
SELECT
  u.id,
  u.email,
  COALESCE(
    NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'name'), '')
  ),
  COALESCE(
    NULLIF(btrim(u.raw_user_meta_data ->> 'avatar_url'), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'picture'), '')
  )
FROM auth.users u
ON CONFLICT (id) DO NOTHING;

REVOKE EXECUTE ON FUNCTION public.set_updated_at() FROM public, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Grants (least-privilege)
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.profiles, public.patients, public.scans, public.diagnoses, public.reports FROM anon;

GRANT SELECT, INSERT ON public.profiles TO authenticated;
-- Restrict UPDATE on profiles so users cannot self-escalate their role column.
GRANT UPDATE (full_name, avatar_url, specialty, institution, updated_at) ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.patients TO authenticated;
GRANT ALL ON public.patients TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.scans TO authenticated;
GRANT ALL ON public.scans TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.diagnoses TO authenticated;
GRANT ALL ON public.diagnoses TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.reports TO authenticated;
GRANT ALL ON public.reports TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Row Level Security (RLS)
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.diagnoses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;

-- profiles
DROP POLICY IF EXISTS "Users read own profile" ON public.profiles;
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (select auth.uid()));

DROP POLICY IF EXISTS "Users insert own profile" ON public.profiles;
CREATE POLICY "Users insert own profile" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (id = (select auth.uid()) AND role = 'clinician');

DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (select auth.uid()))
  WITH CHECK (id = (select auth.uid()));

-- patients
DROP POLICY IF EXISTS "Users read own patients" ON public.patients;
CREATE POLICY "Users read own patients" ON public.patients
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users create own patients" ON public.patients;
CREATE POLICY "Users create own patients" ON public.patients
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users update own patients" ON public.patients;
CREATE POLICY "Users update own patients" ON public.patients
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users delete own patients" ON public.patients;
CREATE POLICY "Users delete own patients" ON public.patients
  FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

-- scans
DROP POLICY IF EXISTS "Users read own scans" ON public.scans;
CREATE POLICY "Users read own scans" ON public.scans
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users add own scans" ON public.scans;
CREATE POLICY "Users add own scans" ON public.scans
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND (
      patient_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patients p
        WHERE p.id = patient_id AND p.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Users update own scans" ON public.scans;
CREATE POLICY "Users update own scans" ON public.scans
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (
    user_id = (select auth.uid())
    AND (
      patient_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patients p
        WHERE p.id = patient_id AND p.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Users delete own scans" ON public.scans;
CREATE POLICY "Users delete own scans" ON public.scans
  FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

-- diagnoses
DROP POLICY IF EXISTS "Users read own diagnoses" ON public.diagnoses;
CREATE POLICY "Users read own diagnoses" ON public.diagnoses
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users create own diagnoses" ON public.diagnoses;
CREATE POLICY "Users create own diagnoses" ON public.diagnoses
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.scans s
      WHERE s.id = scan_id AND s.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users update own diagnoses" ON public.diagnoses;
CREATE POLICY "Users update own diagnoses" ON public.diagnoses
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.scans s
      WHERE s.id = scan_id AND s.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "Users delete own diagnoses" ON public.diagnoses;
CREATE POLICY "Users delete own diagnoses" ON public.diagnoses
  FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

-- reports
DROP POLICY IF EXISTS "Users read own reports" ON public.reports;
CREATE POLICY "Users read own reports" ON public.reports
  FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users create own reports" ON public.reports;
CREATE POLICY "Users create own reports" ON public.reports
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.scans s
      WHERE s.id = scan_id AND s.user_id = (select auth.uid())
    )
    AND (
      diagnosis_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.diagnoses d
        WHERE d.id = diagnosis_id AND d.user_id = (select auth.uid())
      )
    )
    AND (
      patient_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patients p
        WHERE p.id = patient_id AND p.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Users update own reports" ON public.reports;
CREATE POLICY "Users update own reports" ON public.reports
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid()))
  WITH CHECK (
    user_id = (select auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.scans s
      WHERE s.id = scan_id AND s.user_id = (select auth.uid())
    )
    AND (
      diagnosis_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.diagnoses d
        WHERE d.id = diagnosis_id AND d.user_id = (select auth.uid())
      )
    )
    AND (
      patient_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.patients p
        WHERE p.id = patient_id AND p.user_id = (select auth.uid())
      )
    )
  );

DROP POLICY IF EXISTS "Users delete own reports" ON public.reports;
CREATE POLICY "Users delete own reports" ON public.reports
  FOR DELETE TO authenticated
  USING (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 6. Dashboard statistics RPC (matches src/lib/scans.ts)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_scan_stats(p_tz text DEFAULT 'UTC')
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH mine AS (
    SELECT module, confidence, (created_at AT TIME ZONE p_tz)::date AS day
    FROM public.scans
    WHERE user_id = (select auth.uid())
  ),
  today AS (SELECT (now() AT TIME ZONE p_tz)::date AS d)
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM mine),
    'last7', (SELECT count(*) FROM mine, today WHERE day > today.d - 7),
    'avg_confidence', (SELECT avg(confidence) FROM mine),
    'by_module', COALESCE(
      (SELECT jsonb_object_agg(module, n) FROM (SELECT module, count(*) AS n FROM mine GROUP BY module) m),
      '{}'::jsonb),
    'daily', (
      SELECT jsonb_agg(jsonb_build_object('day', g.day, 'count', COALESCE(c.n, 0)) ORDER BY g.day)
      FROM (SELECT (today.d - i) AS day FROM today, generate_series(0, 6) AS i) g
      LEFT JOIN (SELECT day, count(*) AS n FROM mine GROUP BY day) c ON c.day = g.day
    )
  );
$$;

REVOKE EXECUTE ON FUNCTION public.get_scan_stats(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.get_scan_stats(text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Private Storage buckets & RLS policies
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('scans', 'scans', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('reports', 'reports', false, 20971520, ARRAY['application/pdf']),
  ('avatars', 'avatars', false, 2097152, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- scans bucket policies (object path format: <user_id>/<scan_id>.jpg)
DROP POLICY IF EXISTS "Users read own scan images" ON storage.objects;
CREATE POLICY "Users read own scan images" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users upload own scan images" ON storage.objects;
CREATE POLICY "Users upload own scan images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users update own scan images" ON storage.objects;
CREATE POLICY "Users update own scan images" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users delete own scan images" ON storage.objects;
CREATE POLICY "Users delete own scan images" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);

-- reports bucket policies (object path format: <user_id>/<report_id>.pdf)
DROP POLICY IF EXISTS "Users read own reports files" ON storage.objects;
CREATE POLICY "Users read own reports files" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'reports' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users upload own reports files" ON storage.objects;
CREATE POLICY "Users upload own reports files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'reports' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users update own reports files" ON storage.objects;
CREATE POLICY "Users update own reports files" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'reports' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'reports' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users delete own reports files" ON storage.objects;
CREATE POLICY "Users delete own reports files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'reports' AND (storage.foldername(name))[1] = (select auth.uid())::text);

-- avatars bucket policies (object path format: <user_id>/<filename>)
DROP POLICY IF EXISTS "Users read own avatars" ON storage.objects;
CREATE POLICY "Users read own avatars" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users upload own avatars" ON storage.objects;
CREATE POLICY "Users upload own avatars" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users update own avatars" ON storage.objects;
CREATE POLICY "Users update own avatars" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text)
  WITH CHECK (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);

DROP POLICY IF EXISTS "Users delete own avatars" ON storage.objects;
CREATE POLICY "Users delete own avatars" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'avatars' AND (storage.foldername(name))[1] = (select auth.uid())::text);
