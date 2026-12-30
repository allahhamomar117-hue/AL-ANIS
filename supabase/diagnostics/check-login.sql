-- Read-only. Run in Supabase SQL Editor. Loose matching is for inspection only.
WITH input AS (
  SELECT 'انس شويكي1'::text AS original
), target AS (
  SELECT original, 'user-' || encode(sha256(convert_to(original, 'UTF8')), 'hex')
    || '@auth.anis.invalid' AS expected_email,
    translate(original, ' ', '') AS compact
  FROM input
), profiles AS (
  SELECT u.*, to_jsonb(u)->>'email' AS public_email
  FROM public.users u CROSS JOIN target t
  WHERE EXISTS (
    SELECT FROM unnest(ARRAY[u.name, u.username]) AS n(value)
    WHERE regexp_replace(translate(n.value, 'أإآ', 'ااا'),
      U&'[[:space:]\00A0\061C\200B-\200F\2066-\2069\FEFF]+', '', 'g') = t.compact
  )
)
SELECT t.expected_email, p.id AS profile_id, p.name, p.username, p.is_active,
  p.public_email, p.auth_user_id, linked.email AS linked_auth_email,
  linked.email_confirmed_at, linked.banned_until,
  coalesce(linked.encrypted_password, '') <> '' AS linked_has_password,
  derived.id AS expected_auth_id, owner_profile.id AS expected_email_profile_id
FROM target t
LEFT JOIN profiles p ON true
LEFT JOIN auth.users linked ON linked.id = p.auth_user_id
LEFT JOIN auth.users derived ON lower(derived.email) = t.expected_email
LEFT JOIN public.users owner_profile ON owner_profile.auth_user_id = derived.id;
