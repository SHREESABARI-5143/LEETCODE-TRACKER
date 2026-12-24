-- Run after migrations on a disposable test database with one student.
BEGIN;
DO $$
DECLARE
  sid int := (SELECT id FROM students LIMIT 1);
  r leetcode_stats%ROWTYPE;
BEGIN
  ASSERT sid IS NOT NULL;
  UPDATE students SET leetcode_username='fixture_day_boundary' WHERE id=sid;
  INSERT INTO leetcode_stats(student_id,total_solved,baseline_cycle,last_fetch_status)
  VALUES(sid,525,'2026-01-01','OK')
  ON CONFLICT(student_id) DO UPDATE SET total_solved=525,baseline_cycle='2026-01-01',last_fetch_status='OK';
  UPDATE leetcode_stats SET total_solved=527,baseline_cycle='2026-01-02'
    WHERE student_id=sid RETURNING * INTO r;
  ASSERT r.daily_start_total=525 AND r.daily_solved=2;
  UPDATE leetcode_stats SET total_solved=530,daily_start_total=530 WHERE student_id=sid RETURNING * INTO r;
  ASSERT r.daily_start_total=525 AND r.daily_solved=5;
  UPDATE leetcode_stats SET total_solved=0,last_fetch_status='Failed',baseline_cycle=NULL
    WHERE student_id=sid RETURNING * INTO r;
  ASSERT r.total_solved=530 AND r.daily_solved=5;
  UPDATE leetcode_stats SET total_solved=525,baseline_cycle='2026-01-01' WHERE student_id=sid;
  ASSERT NOT FOUND;
  UPDATE students SET leetcode_username='fixture_zero' WHERE id=sid;
  UPDATE leetcode_stats SET total_solved=0,last_fetch_status='OK',baseline_cycle='2026-01-02' WHERE student_id=sid;
  UPDATE leetcode_stats SET total_solved=2 WHERE student_id=sid RETURNING * INTO r;
  ASSERT r.daily_start_total=0 AND r.daily_solved=2;
END $$;
ROLLBACK;
