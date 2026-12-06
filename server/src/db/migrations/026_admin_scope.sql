ALTER TABLE users ADD COLUMN admin_scope TEXT NOT NULL DEFAULT 'MOSQUE'
  CHECK (admin_scope IN ('MOSQUE', 'SECTION'));

UPDATE users
SET admin_scope = 'SECTION'
WHERE role = 'ADMIN'
  AND (
    SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id
  ) > 0
  AND (
    SELECT COUNT(*) FROM user_departments ud WHERE ud.user_id = users.id
  ) < 3;