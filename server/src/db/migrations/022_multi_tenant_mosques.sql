CREATE TABLE IF NOT EXISTS mosques (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  slug       TEXT    NOT NULL UNIQUE,
  logo_url   TEXT,
  is_active  INTEGER NOT NULL DEFAULT 1,
  created_at TEXT    NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO mosques (id, name, slug, is_active)
VALUES (1, 'الأنيس', 'al-anis', 1);

CREATE TABLE users_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  mosque_id     INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id),
  name          TEXT    NOT NULL,
  username      TEXT,
  password_hash TEXT,
  phone_number  TEXT,
  country_code  TEXT    NOT NULL DEFAULT '963',
  role          TEXT    NOT NULL DEFAULT 'TEACHER'
                        CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'SUPERVISOR', 'TEACHER', 'VIEWER')),
  fcm_token     TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (country_code, phone_number)
);

INSERT INTO users_new
  (id, mosque_id, name, username, password_hash, phone_number, country_code,
   role, fcm_token, is_active, created_at)
SELECT
  id, 1, name, username, password_hash, phone_number, country_code,
  role, fcm_token, is_active, created_at
FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (username);

ALTER TABLE user_departments ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE halaqat ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE teacher_halaqat ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE students ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE attendance_sessions ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE attendance_entries ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE fajr_attendance ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE recitations ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE point_transactions ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE awqaf_records ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE assignments ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);
ALTER TABLE student_assignments ADD COLUMN mosque_id INTEGER NOT NULL DEFAULT 1 REFERENCES mosques (id);

CREATE INDEX IF NOT EXISTS idx_users_mosque ON users (mosque_id);
CREATE INDEX IF NOT EXISTS idx_user_departments_mosque ON user_departments (mosque_id);
CREATE INDEX IF NOT EXISTS idx_halaqat_mosque ON halaqat (mosque_id);
CREATE INDEX IF NOT EXISTS idx_teacher_halaqat_mosque ON teacher_halaqat (mosque_id);
CREATE INDEX IF NOT EXISTS idx_students_mosque ON students (mosque_id);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_mosque ON attendance_sessions (mosque_id);
CREATE INDEX IF NOT EXISTS idx_attendance_entries_mosque ON attendance_entries (mosque_id);
CREATE INDEX IF NOT EXISTS idx_fajr_attendance_mosque ON fajr_attendance (mosque_id);
CREATE INDEX IF NOT EXISTS idx_recitations_mosque ON recitations (mosque_id);
CREATE INDEX IF NOT EXISTS idx_point_transactions_mosque ON point_transactions (mosque_id);
CREATE INDEX IF NOT EXISTS idx_awqaf_records_mosque ON awqaf_records (mosque_id);
CREATE INDEX IF NOT EXISTS idx_assignments_mosque ON assignments (mosque_id);
CREATE INDEX IF NOT EXISTS idx_student_assignments_mosque ON student_assignments (mosque_id);