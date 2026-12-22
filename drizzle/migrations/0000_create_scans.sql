CREATE TABLE public.scans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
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
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX scans_user_created_idx ON public.scans (user_id, created_at DESC, id);

GRANT SELECT, INSERT, DELETE ON public.scans TO authenticated;
GRANT ALL ON public.scans TO service_role;

ALTER TABLE public.scans ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own scans" ON public.scans
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Users add own scans" ON public.scans
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users delete own scans" ON public.scans
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

CREATE POLICY "Users read own scan images" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Users upload own scan images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);
CREATE POLICY "Users delete own scan images" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'scans' AND (storage.foldername(name))[1] = (select auth.uid())::text);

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