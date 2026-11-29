CREATE TABLE IF NOT EXISTS fajr_attendance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id  INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  date        TEXT    NOT NULL,
  recorded_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (student_id, date)
);

CREATE INDEX IF NOT EXISTS idx_fajr_date_student ON fajr_attendance (date, student_id);