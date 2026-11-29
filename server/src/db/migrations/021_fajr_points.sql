CREATE TABLE point_transactions_new (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id    INTEGER NOT NULL REFERENCES students (id) ON DELETE CASCADE,
  delta         INTEGER NOT NULL,
  reason        TEXT,
  kind          TEXT    NOT NULL DEFAULT 'manual'
                        CHECK (kind IN ('manual', 'attendance', 'recitation',
                                        'adjustment', 'awqaf', 'assignment', 'fajr')),
  reference_id  INTEGER,
  created_by    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

INSERT INTO point_transactions_new
  (id, student_id, delta, reason, kind, reference_id, created_by, created_at)
SELECT id, student_id, delta, reason, kind, reference_id, created_by, created_at
FROM point_transactions;

DROP TABLE point_transactions;
ALTER TABLE point_transactions_new RENAME TO point_transactions;

CREATE INDEX IF NOT EXISTS idx_points_student ON point_transactions (student_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_points_fajr_reference
  ON point_transactions (kind, reference_id) WHERE kind = 'fajr';

UPDATE students
SET points = points + (
  SELECT COUNT(*) * 20
  FROM fajr_attendance f
  WHERE f.student_id = students.id
    AND NOT EXISTS (
      SELECT 1 FROM point_transactions p
      WHERE p.kind = 'fajr' AND p.reference_id = f.id
    )
);

INSERT INTO point_transactions
  (student_id, delta, reason, kind, reference_id, created_by, created_at)
SELECT f.student_id, 20, 'مكافأة صلاة الفجر', 'fajr', f.id, f.recorded_by, f.created_at
FROM fajr_attendance f
WHERE NOT EXISTS (
  SELECT 1 FROM point_transactions p
  WHERE p.kind = 'fajr' AND p.reference_id = f.id
)
ON CONFLICT (kind, reference_id) WHERE kind = 'fajr' DO NOTHING;