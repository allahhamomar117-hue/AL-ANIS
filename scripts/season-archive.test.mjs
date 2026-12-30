import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

// No connection string, filesystem or real accounts. Supabase JWT identity is simulated locally.
test("season archive migration and transactional closure", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
    $$;
    GRANT USAGE ON SCHEMA auth TO authenticated;
  `);
  const folder = "supabase/migrations/";
  for (const file of readdirSync(folder).filter(f => f.endsWith(".sql")).sort()) {
    // The in-memory build ships without ICU.
    const sql = readFileSync(folder + file, "utf8").replaceAll('COLLATE pg_catalog."ar-x-icu"', '');
    try {
      if (file.startsWith("015_")) {
        await db.exec(`UPDATE public.mosques SET quick_add_reasons='["مخصصة","مبادرة إيجابية"]',
          quick_deduct_reasons=E'ملاحظة\\nتأخر متكرر' WHERE id=1`);
      }
      await db.exec(sql);
    } catch (e) {
      throw new Error([file, e.message, e.position, e.where].join(" "));
    }
  }
  async function value(sql, args = []) {
    const { rows } = await db.query(sql, args);
    return Object.values(rows[0])[0];
  }
  const reasons = async (column, id = 1) => JSON.parse(await value(
    "SELECT " + column + " FROM public.mosques WHERE id=$1", [id]));
  const additions = await reasons("quick_add_reasons");
  const deductions = await reasons("quick_deduct_reasons");
  assert.equal(additions.length, 8);
  assert.equal(deductions.length, 6);
  assert.deepEqual(additions.slice(0,2), ["مخصصة","مبادرة إيجابية"]);
  assert.deepEqual(deductions.slice(0,2), ["ملاحظة","تأخر متكرر"]);
  await db.exec("UPDATE public.mosques SET quick_add_reasons='[]' WHERE id=1");
  await db.exec(readFileSync(folder + "015_quick_reasons.sql", "utf8"));
  assert.deepEqual(await reasons("quick_add_reasons"), []);
  assert.deepEqual(await reasons("quick_deduct_reasons"), deductions);
  const login = id => db.exec(`RESET ROLE; SET ROLE authenticated;
    SET request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000${id}';`);
  const label = "2026-2027";
  const start = "2024-09-01";
  const preview = (from = start, season = label) =>
    value("select public.rpc_preview_season_close(1,$1,$2)", [season, from]);
  const close = (snapshot, phrase = "تصفير السنة 2026-2027", ack = true) =>
    value("select public.rpc_close_season(1,$1,$2,$3,$4,$5::jsonb)",
      [snapshot.seasonLabel, snapshot.startedAt, phrase, ack, JSON.stringify(snapshot)]);
  const stats = (mid = 1, dept = null) => value("select public.rpc_statistics_seasons($1,$2)", [mid,dept]);
  await db.exec(`
    -- Model a mid-June closure and leave already scheduled activities untouched.
    CREATE OR REPLACE FUNCTION anis_seasons.today() RETURNS date LANGUAGE sql STABLE
      AS 'SELECT DATE ''2025-06-17''';
    INSERT INTO public.mosques(name,slug) VALUES ('B','b');
    INSERT INTO auth.users(id) SELECT ('00000000-0000-0000-0000-00000000000'||i)::uuid FROM generate_series(1,7) i;
    INSERT INTO public.users(name,role,auth_user_id)
      SELECT 'u'||i,r,('00000000-0000-0000-0000-00000000000'||i)::uuid
      FROM unnest(ARRAY['SUPER_ADMIN','ADMIN','SUPERVISOR','TEACHER','VIEWER','ADMIN','SUPER_ADMIN']) WITH ORDINALITY x(r,i);
    UPDATE public.users SET admin_scope='SECTION' WHERE id=6;
    UPDATE public.users SET is_active=false WHERE id=7;
    INSERT INTO public.user_departments(user_id,department) VALUES (3,'PRIMARY'),(6,'PRIMARY');
    INSERT INTO public.halaqat(mosque_id,name,department,teacher_id) VALUES
      (1,'one','PRIMARY',4),(1,'two','INTENSIVE',NULL),(2,'three','PRIMARY',NULL);
    INSERT INTO public.students(mosque_id,halaqa_id,name,code,points) VALUES
      (1,1,'private-name','A',113),(1,2,'second','B',34),(2,3,'third','C',20);
    INSERT INTO public.tribes(mosque_id,name,score) VALUES (1,'tribe',80);
    INSERT INTO public.badges(mosque_id,title,required_flags) VALUES (1,'badge',10);
    INSERT INTO public.tribe_badges(mosque_id,tribe_id,badge_id) VALUES (1,1,1);
    INSERT INTO public.attendance_sessions(mosque_id,halaqa_id,date)
      VALUES (1,1,'2025-06-17'),(1,1,'2025-06-18'),(2,3,'2025-06-17');
    INSERT INTO public.attendance_entries(mosque_id,session_id,student_id,status)
      VALUES (1,1,1,'late'),(1,2,1,'present'),(2,3,3,'present');
    INSERT INTO public.attendance_sessions(halaqa_id,date)
      SELECT 2,date '2024-12-22'+i FROM generate_series(1,9) i;
    INSERT INTO public.attendance_entries(session_id,student_id,status)
      SELECT i,2,CASE WHEN i=4 THEN 'present' WHEN i=5 THEN 'excused' ELSE 'absent' END FROM generate_series(4,12) i;
    INSERT INTO public.assignments(mosque_id,halaqa_id,date,title) VALUES
      (1,2,'2024-12-31','private task'),(1,2,'2025-06-18','keep'),(2,3,'2024-12-31','keep');
    INSERT INTO public.student_assignments(assignment_id,student_id) VALUES (1,2),(2,2);
    INSERT INTO public.fajr_attendance(mosque_id,student_id,date)
      VALUES (1,1,'2024-09-01'),(1,1,'2024-09-02'),(1,2,'2024-12-31'),(2,3,'2024-12-31'),(1,1,'2025-06-18');
    INSERT INTO public.recitations(student_id,halaqa_id,type,page_number,rating,recited_at)
      VALUES (1,1,'half',8,'good','2024-09-01'),(2,2,'full',9,'excellent','2024-10-01');
    INSERT INTO public.awqaf_records(student_id,exam_month,status)
      VALUES (1,'2024-09','passed'),(1,'2024-10','failed'),(2,'2024-12','nominated');
    INSERT INTO public.point_transactions(mosque_id,student_id,kind,reference_id,delta,reason)
      VALUES (1,1,'attendance',1,10,'old'),(1,1,'fajr',1,20,'old'),(1,1,'fajr',2,20,'old'),
        (1,2,'assignment',1,25,'old'),(1,2,'attendance',4,9,'old'),
        (1,1,'manual',NULL,3,'keep'),(1,1,'awqaf',1,30,'keep'),(1,1,'recitation',1,20,'keep'),
        (2,3,'fajr',4,20,'keep'),(1,1,'attendance',2,10,'keep');
  `);
  assert.equal((await reasons("quick_add_reasons", 2)).length, 7);
  assert.equal((await reasons("quick_deduct_reasons", 2)).length, 5);

  // Crossing September and January without a close must preserve one label and both passes.
  await db.exec(`BEGIN;
    CREATE OR REPLACE FUNCTION anis_seasons.today() RETURNS date LANGUAGE sql STABLE
      AS 'SELECT DATE ''2027-01-02''';
    INSERT INTO public.awqaf_records(mosque_id,student_id,exam_month,status)
      VALUES (2,3,'2026-08','passed'), (2,3,'2026-09','passed');`);
  await login(1);
  const combined = (await stats(2)).seasons;
  assert.deepEqual(combined.map(s => s.seasonLabel), ["2026-2027"]);
  assert.equal(combined[0].monthly.reduce((n,m) => n + m.passed, 0), 2);
  const combinedPreview = await value("select public.rpc_preview_season_close(2,$1,$2)",
    [label, combined[0].startedAt]);
  assert.equal(combinedPreview.totals.passed, 2);
  assert.equal(combinedPreview.throughDate, "2027-01-02");
  await db.exec("ROLLBACK");
  await db.exec("SET ROLE anon");
  await assert.rejects(preview(),/permission denied/);
  await assert.rejects(value("SELECT * FROM public.stats_archives"), /permission denied/);
  await login(1);
  await assert.rejects(value("select anis_seasons.snapshot(1,null,null,false)"),/permission denied/);
  const initial = await preview();
  const live = (await stats()).seasons.find(s => s.seasonLabel === label);
  assert.equal(initial.counts.entries,10);
  assert.equal(initial.counts.rewards,5);
  assert.equal(live.monthly[0].month,9);
  assert.equal(live.monthly[0].pages,0.5);
  assert.equal(live.monthly[1].pages,1);
  assert.equal(live.fajrParticipants,2);
  assert.equal(live.fajrTotal,3);
  assert.equal(live.startedAt,start);
  assert.equal(live.endedAt,null);
  assert.equal(initial.throughDate,"2025-06-17");
  assert.deepEqual(live.monthly.map(m => m.month),[9,10,11,12,1,2,3,4,5,6]);
  assert.deepEqual(live.monthly.map(m => m.year),[2024,2024,2024,2024,2025,2025,2025,2025,2025,2025]);
  assert.equal(live.monthly.at(-1).attended,1);
  assert.deepEqual(initial.summary.monthly,live.monthly);
  await assert.rejects(preview("2024-09-02"), /المعاينة/);
  await assert.rejects(close({ ...initial, startedAt: "2024-09-02" }), /المعاينة/);
  assert.equal(JSON.stringify(initial).includes('private-name'),false);
  await assert.rejects(close({ ...initial, mosqueId: 2 }), /المعاينة/);
  await assert.rejects(close(initial,"تصفير السنة 2026-2027 "));
  await assert.rejects(close(initial,undefined,false));
  await assert.rejects(close(initial,null,null));
  await assert.rejects(value("select public.rpc_preview_season_close(NULL,'2026-2027','2024-09-01')"));
  await assert.rejects(preview(start, "2024-2026"));
  await assert.rejects(preview("2025-09-01","2027-2028"));
  await assert.rejects(preview("2001-09-01","2001-2002"),/المعاينة/);
  await assert.rejects(close(initial,"تصفير السنة 2024"),/العبارة/);
  await assert.rejects(db.exec("DELETE FROM public.stats_archives"),/permission denied/);
  for (const id of [2,3,4,5,6,7]) {
    await login(id);
    await assert.rejects(preview(), /Forbidden/);
    await assert.rejects(close(initial), /Forbidden/);
    await assert.rejects(stats(2));
    await assert.rejects(stats(null));
  }
  await db.exec("RESET ROLE; UPDATE public.attendance_sessions SET notes='edit' WHERE id=1");
  await login(1);
  await assert.rejects(close(initial), /المعاينة/);
  await db.exec("RESET ROLE; UPDATE public.attendance_entries SET mosque_id=2 WHERE session_id=1");
  await login(1);
  await assert.rejects(preview(), /مراجعة/);
  await db.exec(`RESET ROLE; UPDATE public.attendance_entries SET mosque_id=1 WHERE session_id=1;
    CREATE FUNCTION public.damage_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.attended := NEW.attended + 1; RETURN NEW; END $$;
    CREATE TRIGGER damage_archive BEFORE INSERT ON public.stats_archives
      FOR EACH ROW EXECUTE FUNCTION public.damage_snapshot();`);
  await login(1);
  const snapshot = await preview();
  await assert.rejects(close(snapshot), /Archive verification failed/);
  assert.equal(await value("SELECT count(*)::int FROM public.stats_archives"),0);
  await db.exec("RESET ROLE; DROP TRIGGER damage_archive ON public.stats_archives");
  // A late fault must undo the archive, the settlement and every prior removal.
  await db.exec(`RESET ROLE;
    CREATE FUNCTION public.simulate_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected failure'; END $$;
    CREATE TRIGGER fail_close BEFORE DELETE ON public.fajr_attendance
      FOR EACH ROW EXECUTE FUNCTION public.simulate_failure();`);
  await login(1);
  await assert.rejects(close(snapshot),/injected failure/);
  assert.equal(await value("SELECT count(*)::int FROM public.stats_archives"),0);
  await db.exec("RESET ROLE; DROP TRIGGER fail_close ON public.fajr_attendance");
  assert.equal(await value("SELECT count(*)::int FROM public.point_transactions"),10);
  assert.equal(await value("SELECT count(*)::int FROM public.attendance_entries"),12);
  await login(1);
  assert.deepEqual(await preview(),snapshot);
  const result = await close(snapshot);
  await assert.rejects(close(snapshot),/مسبقاً/);
  const closed = (await stats()).seasons.find(s => s.seasonLabel === label);
  assert.ok(result.endedAt);
  assert.deepEqual(closed,{...live,archived:true,endedAt:result.endedAt});
  assert.equal(await value("SELECT season_label FROM public.stats_archives"),label);
  assert.equal(await value("SELECT started_at::text FROM public.stats_archives"),start);
  assert.equal(await value("SELECT through_date::text FROM public.stats_archives"),"2025-06-17");
  assert.equal(await value("SELECT ended_at BETWEEN now() - interval '1 minute' AND now() FROM public.stats_archives"),true);
  assert.equal((await stats(null)).seasons.filter(s => s.seasonLabel === label).length,2);
  assert.equal(await value("SELECT attendance_rate::int FROM public.stats_archives"),20);
  assert.equal(await value("SELECT archived_by FROM public.stats_archives"),1);
  assert.equal(await value("SELECT public.rpc_is_season_closed(1,'2025-06-17')"),true);
  assert.equal(await value("SELECT public.rpc_is_season_closed(1,'2025-06-18')"),false);
  assert.equal(await value("SELECT public.rpc_is_season_closed(2,'2024-09-01')"),false);
  for (const id of [3,6]) {
    await login(id);
    assert.equal(await value("SELECT count(*)::int FROM public.stats_archives"),0);
    await assert.rejects(stats(1,"INTENSIVE"));
    const section = (await stats(1,"PRIMARY")).seasons.find(s => s.seasonLabel === label);
    assert.equal(section.fajrTotal,2);
    assert.equal(section.monthly[1].pages,0);
  }
  await login(4);
  assert.equal((await stats()).seasons.some(s => s.seasonLabel === label),false);
  await login(5);
  await assert.rejects(stats());
  await login(2);
  assert.equal(await value("SELECT count(*)::int FROM public.stats_archives"),1);
  await db.exec("RESET ROLE");
  await assert.rejects(db.exec("INSERT INTO public.fajr_attendance(student_id,date) VALUES(1,'2025-06-17')"),/مغلق/);
  await assert.rejects(db.exec("UPDATE public.assignments SET date='2024-12-31' WHERE id=2"),/مغلق/);
  await assert.rejects(db.exec("INSERT INTO public.attendance_sessions(halaqa_id,date) VALUES (1,'2025-04-01')"), /مغلق/);
  await assert.rejects(db.exec("INSERT INTO public.awqaf_records(student_id,exam_month) VALUES(1,'2025-06')"), /مغلق/);
  await assert.rejects(db.exec("UPDATE public.recitations SET recited_at='2025-09-01' WHERE id=1"), /مغلق/);
  assert.equal(await value("SELECT page_number FROM public.recitations WHERE student_id=1"),8);
  assert.equal(await value("SELECT status FROM public.awqaf_records WHERE student_id=1 AND exam_month='2024-09'"),"passed");
  for (const [table,count] of Object.entries({
    students:3,halaqat:3,tribes:1,tribe_badges:1,badges:1,awqaf_records:3,recitations:2,
    attendance_sessions:2,attendance_entries:2,assignments:2,student_assignments:1,fajr_attendance:2,
  })) assert.equal(await value(`SELECT count(*)::int FROM public.${table}`),count,table);
  assert.equal(await value("SELECT points FROM public.students WHERE id=1"),113);
  assert.equal(await value("SELECT points FROM public.students WHERE id=2"),34);
  assert.equal(await value("SELECT count(*)::int FROM public.point_transactions WHERE reason='keep'"),5);
  assert.equal(await value("SELECT count(*)::int FROM public.point_transactions WHERE reason='old'"),0);
  assert.deepEqual((await db.query("SELECT student_id,delta,reference_id FROM public.point_transactions WHERE kind='adjustment' ORDER BY student_id")).rows,
    [{student_id:1,delta:50,reference_id:null},{student_id:2,delta:34,reference_id:null}]);

  assert.equal(await value(`SELECT bool_and(p.created_at = a.ended_at AND p.reason = 'تسوية السنة 2026-2027')
    FROM public.point_transactions p JOIN public.stats_archives a USING(mosque_id)
    WHERE p.kind='adjustment'`), true);

  // Start the next season before September and close it before December.
  await db.exec(`
    CREATE OR REPLACE FUNCTION anis_seasons.today() RETURNS date LANGUAGE sql STABLE
      AS 'SELECT DATE ''2025-11-02''';
    INSERT INTO public.fajr_attendance(student_id,date) VALUES (1,'2025-11-02'),(1,'2025-11-03');
    INSERT INTO public.recitations(student_id,halaqa_id,type,page_number,rating,recited_at)
      VALUES (1,1,'full',13,'good','2025-09-01');
    INSERT INTO public.awqaf_records(student_id,exam_month,status) VALUES (1,'2025-09','passed');
  `);
  await login(1);
  const secondLabel = "2027-2028";
  const next = (await stats()).seasons.find(s => s.seasonLabel === secondLabel);
  assert.equal(next.startedAt,"2025-06-18");
  assert.equal(next.fajrTotal,2);
  assert.equal(next.monthly.find(m => m.month === 9).pages,1);
  await assert.rejects(preview("2025-06-17",secondLabel),/المعاينة/);
  const second = await preview("2025-06-18",secondLabel);
  assert.equal(second.throughDate,"2025-11-02");
  assert.equal(second.totals.candidates,1);
  assert.equal(second.counts.rewards,1);
  await close(second, "تصفير السنة 2027-2028");
  assert.deepEqual((await stats()).seasons.map(s => [s.seasonLabel,s.archived,s.startedAt]),
    [[label,true,start],[secondLabel,true,"2025-06-18"]]);
  assert.equal(await value("select public.rpc_is_season_closed(1,'2025-11-03')"),false);
  await db.exec("RESET ROLE");
  assert.equal(await value("SELECT count(*)::int FROM public.fajr_attendance WHERE mosque_id=1 AND date='2025-11-03'"),1);
});
