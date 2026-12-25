-- Only the login-linked function may resolve an identifier before authentication.
BEGIN;
CREATE OR REPLACE FUNCTION public.resolve_linked_login(identifier text)
RETURNS TABLE (auth_id uuid, login_email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  WITH input AS (
    SELECT lower(btrim(regexp_replace(identifier, U&'[[:space:]\00A0\200E\200F\2066-\2069\FEFF]+', ' ', 'g'))) AS normalized
  ), candidates AS (
    SELECT u.auth_user_id,
      CASE WHEN btrim(u.name) = btrim(identifier) THEN 1
           WHEN btrim(u.username) = btrim(identifier) THEN 2
           ELSE 3 END AS priority
    FROM public.users u CROSS JOIN input
    WHERE normalized <> '' AND u.is_active AND EXISTS (
      SELECT FROM unnest(ARRAY[u.name, u.username]) AS n(value)
      WHERE lower(btrim(regexp_replace(n.value, U&'[[:space:]\00A0\200E\200F\2066-\2069\FEFF]+', ' ', 'g')))
          = normalized
    )
  ), best AS (
    SELECT auth_user_id FROM candidates WHERE priority = (SELECT min(priority) FROM candidates)
  )
  SELECT a.id, a.email::text FROM best JOIN auth.users a ON a.id = best.auth_user_id
  WHERE (SELECT count(*) FROM best) = 1 AND a.email IS NOT NULL
    -- Skip addresses already attempted by the browser.
    AND lower(a.email) <> (SELECT 'user-' || encode(sha256(convert_to(normalized, 'UTF8')), 'hex') || '@auth.anis.invalid' FROM input)
    AND lower(a.email) <> lower(btrim(identifier))
$$;
REVOKE ALL ON FUNCTION public.resolve_linked_login(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_linked_login(text) TO service_role;
COMMIT;
