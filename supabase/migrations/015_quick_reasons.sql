-- Merge once. Later saves (including empty lists) are authoritative.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.merge_reasons(raw text, defaults jsonb) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  items jsonb;
  reason text;
BEGIN
  BEGIN
    items := coalesce(raw::jsonb, '[]'::jsonb);
  EXCEPTION WHEN invalid_text_representation THEN
    items := NULL;
  END;
  IF jsonb_typeof(items) IS DISTINCT FROM 'array' THEN
    SELECT coalesce(jsonb_agg(line ORDER BY n),'[]'::jsonb) INTO items
    FROM regexp_split_to_table(raw, E'\r?\n') WITH ORDINALITY AS lines(line,n)
    WHERE btrim(line) <> '';
  END IF;
  FOR reason IN SELECT jsonb_array_elements_text(defaults) LOOP
    IF NOT EXISTS (SELECT FROM jsonb_array_elements_text(items) r WHERE btrim(r) = reason) THEN
      items := items || jsonb_build_array(reason);
    END IF;
  END LOOP;
  RETURN items::text;
END;
$$;

DO $$
DECLARE
  additions constant jsonb := '["مشاركة متميزة في الدرس","مشاركة في الدرس الجماعي","مساعدة الزملاء / المعلم","حسن الأدب والالتزام","إتقان الحفظ والمراجعة","مبادرة إيجابية","حضور مبكر ومواظبة"]';
  deductions constant jsonb := '["مشاغبة أثناء الدرس","عدم الالتزام بالهدوء","تأخر متكرر","تقصير في الحفظ / المراجعة","عدم احترام التعليمات"]';
BEGIN
  -- The installed defaults also mark a completed seed on manual re-runs.
  IF NOT EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'public'
    AND table_name = 'mosques' AND column_name = 'quick_add_reasons' AND column_default IS NOT NULL) THEN
    UPDATE public.mosques SET
      quick_add_reasons = pg_temp.merge_reasons(quick_add_reasons, additions),
      quick_deduct_reasons = pg_temp.merge_reasons(quick_deduct_reasons, deductions);
    EXECUTE format('ALTER TABLE public.mosques
      ALTER COLUMN quick_add_reasons SET DEFAULT %L,
      ALTER COLUMN quick_deduct_reasons SET DEFAULT %L', additions, deductions);
  END IF;
END;
$$;
DROP FUNCTION pg_temp.merge_reasons(text,jsonb);
COMMIT;
