// S2, S3, S5: every db.ts mutation of a course in a locked semester is rejected and changes nothing.
// Same harness as campusModuleInfoDb.test.ts: the real db.ts is loaded and only the Tauri boundary is replaced
// (node:sqlite for the SQL plugin, temp paths for invoke()). No real NOTAZOD database is opened.
// The lock is produced by storing a Campus corte 3 closing date (campus_group_module_info.period_dates) relative
// to the real local today: the semester stays editable through closes + 7 days and locks from closes + 8 days
// (S2 grace period). periods.end is an internal default and never decides the lock (L8).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempDir = mkdtempSync(join(tmpdir(), "notazod-semester-lock-"));
const connections = [];
let backups = 0;

globalThis.__notazodTestEnv = { MODE: "test", VITE_NOTAZOD_DB_NAME: "unused.db" };
globalThis.__notazodSqlDatabase = {
  async load(url) {
    const connection = new DatabaseSync(join(tempDir, url.replace(/^sqlite:/, "")), { timeout: 5000 });
    connection.exec("PRAGMA foreign_keys = ON");
    connections.push(connection);
    const bind = (sql, values) => {
      const params = {};
      for (const match of sql.matchAll(/\$(\d+)/g)) params[`$${match[1]}`] = values[Number(match[1]) - 1];
      return params;
    };
    return {
      execute: async (sql, values = []) => {
        if (/^\s*(BEGIN|COMMIT|ROLLBACK)\b/.test(sql)) { connection.exec(sql); return { rowsAffected: 0, lastInsertId: 0 }; }
        const result = connection.prepare(sql).run(bind(sql, values));
        return { rowsAffected: Number(result.changes), lastInsertId: Number(result.lastInsertRowid) };
      },
      select: async (sql, values = []) => connection.prepare(sql).all(bind(sql, values)).map((row) => ({ ...row })),
    };
  },
};
globalThis.__notazodInvoke = async (command) => {
  if (command === "apply_pending_restore") return false;
  if (command === "resolve_backup_path") return join(tempDir, `backup-${++backups}.db`);
  throw new Error(`Unexpected command in test: ${command}`);
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@tauri-apps/plugin-sql") return { url: "notazod-mock:plugin-sql", shortCircuit: true };
    if (specifier === "@tauri-apps/api/core") return { url: "notazod-mock:api-core", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "notazod-mock:plugin-sql") return { format: "module", source: "export default globalThis.__notazodSqlDatabase;", shortCircuit: true };
    if (url === "notazod-mock:api-core") return { format: "module", source: "export const invoke = (...args) => globalThis.__notazodInvoke(...args);", shortCircuit: true };
    const result = nextLoad(url, context);
    if (!url.includes("/src/lib/db.ts")) return result;
    return { ...result, source: String(result.source).replaceAll("import.meta.env", "globalThis.__notazodTestEnv") };
  },
});

after(() => {
  for (const connection of connections) { try { connection.close(); } catch { /* already closed */ } }
  rmSync(tempDir, { recursive: true, force: true });
});

let loads = 0;
async function openDb(dbName) {
  globalThis.__notazodTestEnv = { MODE: "test", VITE_NOTAZOD_DB_NAME: dbName };
  const db = await import(`../src/lib/db.ts?db=${dbName}&load=${++loads}`);
  await db.initDatabase();
  return db;
}

function withConnection(dbName, fn) {
  const connection = new DatabaseSync(join(tempDir, dbName));
  try { return fn(connection); } finally { connection.close(); }
}

// Every row of every table, in storage order.
function snapshot(dbName) {
  return withConnection(dbName, (connection) => {
    const tables = connection.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
    return Object.fromEntries(tables.map(({ name }) => [name, connection.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all().map((row) => ({ ...row }))]));
  });
}

const pad = (value) => String(value).padStart(2, "0");
const localDay = (offset) => {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};
// Corte 3 closing dates whose grace period ended yesterday (locked) and ends today (last editable day).
// Computed at call time so a run crossing local midnight stays consistent with db.ts's own today.
const lockedEnd = () => localDay(-8);
const lastOpenEnd = () => localDay(-7);

// Stores the Campus corte dates of one synced group of the course, as a sync does (period_dates JSON).
function setCampusCorte3Closes(dbName, courseId, closes, key = "k-lock") {
  const periodDates = JSON.stringify([{ period: 1, opens: "2026-01-10", closes: "2026-02-10" }, { period: 3, opens: null, closes }]);
  withConnection(dbName, (connection) => {
    connection.prepare("INSERT OR REPLACE INTO campus_course_groups (course_id, campus_key, program, group_name, schedule, room) VALUES (?, ?, 'Ingeniería', ?, '', '')").run(courseId, key, `Grupo ${key}`);
    connection.prepare("INSERT OR REPLACE INTO campus_group_module_info (course_id, campus_key, period_dates, module_components) VALUES (?, ?, ?, '[]')").run(courseId, key, periodDates);
  });
}

function setPeriodsEnd(dbName, courseId, end) {
  withConnection(dbName, (connection) => connection.prepare("UPDATE periods SET end = ? WHERE course_id = ?").run(end, courseId));
}

function moveToSemester(dbName, courseId, semester) {
  withConnection(dbName, (connection) => connection.prepare("UPDATE courses SET semester = ? WHERE id = ?").run(semester, courseId));
}

async function rejectionOf(promise) {
  try { await promise; } catch (error) { return error; }
  return null;
}

const LOCKED = "2026-1";
const MESSAGE = `El semestre ${LOCKED} está cerrado: no se puede modificar.`;
const studentDraft = (courseId, n) => ({ courseId, fullName: `Student ${n}`, code: String(n), documentId: `doc-${n}`, institutionalEmail: `s${n}@u.co`, personalEmail: `s${n}@g.co` });

let seeds = 0;
// A course of LOCKED with students, grades and history, a group, attendance and a correction; then its Campus
// corte 3 grace period ends yesterday. Its periods.end keeps the default (today + 90), which must not matter.
async function seedLocked() {
  const dbName = `locked-${++seeds}.db`;
  const db = await openDb(dbName);
  const course = await db.createCourse("Bases de datos", LOCKED);
  const periods = await db.listPeriods(course.id);
  const student = await db.createStudent(studentDraft(course.id, 1));
  const other = await db.createStudent(studentDraft(course.id, 2));
  const items = await db.listGradeItems(course.id, periods[0].id);
  await db.saveGrade({ studentId: student.id, itemId: items[0].id, value: 4, pending: 0 });
  const group = await db.createGroup(periods[0].id, "Grupo 1");
  await db.assignStudentToGroup(periods[0].id, student.id, group.id);
  const session = await db.createAttendanceSession(course.id, { date: "2026-05-04", startTime: "08:00", hours: 2 }, { [student.id]: [1] });
  await db.correctAttendance(session.id, student.id, { action: "excuse", motive: "Cita médica" });
  setCampusCorte3Closes(dbName, course.id, lockedEnd());
  return { dbName, db, course, periods, student, other, items, group, session };
}

const syncGroup = { key: "k1", program: "Ingeniería", group: "Grupo B", schedule: "JUE 15:00-18:00", room: "Sala 4", moduleInfo: { periods: [{ period: 3, opens: "2026-05-01", closes: "2026-06-01" }], components: [] } };

// Each public mutation, called on the seeded locked course.
const MUTATIONS = {
  createCourse: ({ db }) => db.createCourse("Nuevo curso", LOCKED),
  setCourseColor: ({ db, course }) => db.setCourseColor(course.id, "teal"),
  deleteCourse: ({ db, course }) => db.deleteCourse(course.id),
  createStudent: ({ db, course }) => db.createStudent(studentDraft(course.id, 3)),
  updatePeriod: ({ db, periods }) => db.updatePeriod({ ...periods[0], activityPercent: 50, examPercent: 50 }),
  "setPeriodClosed(true)": ({ db, periods }) => db.setPeriodClosed(periods[0].id, true),
  "setPeriodClosed(false)": ({ db, periods }) => db.setPeriodClosed(periods[0].id, false),
  createGradeItem: ({ db, course, periods }) => db.createGradeItem(course.id, periods[0].id, "Taller"),
  renameGradeItem: ({ db, items }) => db.renameGradeItem(items[0].id, "Otro nombre"),
  deleteGradeItem: ({ db, items }) => db.deleteGradeItem(items[0].id),
  saveGrade: ({ db, other, items }) => db.saveGrade({ studentId: other.id, itemId: items[0].id, value: 3, pending: 0 }),
  deleteGrade: ({ db, student, items }) => db.deleteGrade(student.id, items[0].id),
  undoLastGrade: ({ db, student, items }) => db.undoLastGrade(student.id, items[0].id),
  createGroup: ({ db, periods }) => db.createGroup(periods[0].id, "Grupo 2"),
  renameGroup: ({ db, group }) => db.renameGroup(group.id, "Grupo X"),
  deleteGroup: ({ db, group }) => db.deleteGroup(group.id),
  assignStudentToGroup: ({ db, periods, other, group }) => db.assignStudentToGroup(periods[0].id, other.id, group.id),
  copyGroupsFromPeriod: ({ db, periods }) => db.copyGroupsFromPeriod(periods[0].id, periods[1].id),
  saveGroupGrade: ({ db, group, items }) => db.saveGroupGrade(group.id, items[0].id, 3, 0),
  createAttendanceSession: ({ db, course }) => db.createAttendanceSession(course.id, { date: "2026-05-05", startTime: "08:00", hours: 2 }, {}),
  correctAttendance: ({ db, session, student }) => db.correctAttendance(session.id, student.id, { action: "present" }),
  "applyCourseSync (add)": ({ db, course }) => db.applyCourseSync([{ kind: "add", campusGroups: [syncGroup], groupKeys: ["k1"], courseId: course.id, courseName: course.name, toAdd: [studentDraft(course.id, 4)], skipped: [], notInCampus: [], periodImports: [{ period: 1, grades: [{ code: "2", value: 4 }] }], periodSkips: [] }]),
  "applyCourseSync (create)": ({ db }) => db.applyCourseSync([{ kind: "create", campusGroups: [syncGroup], groupKeys: ["k1"], courseName: "Curso del Campus", semester: LOCKED, toAdd: [studentDraft("", 5)], skipped: [], periodImports: [], periodSkips: [] }]),
};

for (const [name, mutate] of Object.entries(MUTATIONS)) {
  test(`S5: ${name} in a locked semester rejects with the lock message and changes nothing`, async () => {
    const seed = await seedLocked();
    const before = snapshot(seed.dbName);
    const backupsBefore = backups;

    const error = await rejectionOf(mutate(seed));

    assert.equal(error?.message, MESSAGE);
    assert.deepEqual(snapshot(seed.dbName), before);
    assert.equal(backups, backupsBefore, "no backup is taken before the lock check");
  });
}

test("S5: a sync plan touching a locked semester writes nothing even when an earlier action is open", async () => {
  const seed = await seedLocked();
  const open = await seed.db.createCourse("Abierto", "2026-2");
  await seed.db.listPeriods(open.id);
  setCampusCorte3Closes(seed.dbName, open.id, lastOpenEnd());
  const before = snapshot(seed.dbName);

  const error = await rejectionOf(seed.db.applyCourseSync([
    { kind: "add", campusGroups: [syncGroup], groupKeys: ["k1"], courseId: open.id, courseName: open.name, toAdd: [studentDraft(open.id, 6)], skipped: [], notInCampus: [], periodImports: [], periodSkips: [] },
    { kind: "add", campusGroups: [], groupKeys: [], courseId: seed.course.id, courseName: seed.course.name, toAdd: [studentDraft(seed.course.id, 7)], skipped: [], notInCampus: [], periodImports: [], periodSkips: [] },
  ]));

  assert.equal(error?.message, MESSAGE);
  assert.deepEqual(snapshot(seed.dbName), before);
});

test("S2: the Campus corte 3 date locks even though periods.end is still in the future", async () => {
  const seed = await seedLocked();
  const ends = withConnection(seed.dbName, (connection) => connection.prepare("SELECT end FROM periods WHERE course_id = ? AND number = 3").get(seed.course.id).end);
  assert.ok(ends > localDay(0), `default periods.end ${ends} is in the future`);
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
});

test("S2: periods.end alone never locks a semester", async () => {
  const dbName = "periods-end-only.db";
  const db = await openDb(dbName);
  const course = await db.createCourse("Sin Campus", LOCKED);
  await db.listPeriods(course.id);
  setPeriodsEnd(dbName, course.id, "2000-01-01");

  assert.equal(await db.isSemesterLocked(LOCKED), false);
  await db.setCourseColor(course.id, "teal");
  await db.createStudent(studentDraft(course.id, 1));
  assert.equal((await db.listCourses())[0].students, 1);
});

test("S2: a Campus group without a corte 3 closing date does not lock", async () => {
  const dbName = "no-corte-3.db";
  const db = await openDb(dbName);
  const course = await db.createCourse("Sin corte 3", LOCKED);
  await db.listPeriods(course.id);
  setCampusCorte3Closes(dbName, course.id, null);
  setPeriodsEnd(dbName, course.id, "2000-01-01");

  assert.equal(await db.isSemesterLocked(LOCKED), false);
  await db.setCourseColor(course.id, "pink");
});

test("L8: a never-opened course in a locked semester gets its default cortes, keeps the lock and rejects mutations", async () => {
  const seed = await seedLocked();
  // createCourse refuses a locked semester, so the course is created elsewhere and moved in.
  const bare = await seed.db.createCourse("Sin cortes", "2026-2");
  moveToSemester(seed.dbName, bare.id, LOCKED);

  const periods = await seed.db.listPeriods(bare.id);

  assert.deepEqual(periods.map((period) => period.number), [1, 2, 3]);
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
  const before = snapshot(seed.dbName);
  assert.equal((await rejectionOf(seed.db.createStudent(studentDraft(bare.id, 8))))?.message, MESSAGE);
  assert.equal((await rejectionOf(seed.db.updatePeriod({ ...periods[0], activityPercent: 50, examPercent: 50 })))?.message, MESSAGE);
  assert.deepEqual(snapshot(seed.dbName), before);
});

test("S5: reading a locked course writes nothing: empty cortes get no default activities", async () => {
  const seed = await seedLocked();
  const before = snapshot(seed.dbName);

  // Corte 3 of the seeded course has no activities yet: it reads as empty instead of getting defaults.
  assert.deepEqual(await seed.db.listGradeItems(seed.course.id, seed.periods[2].id), []);
  assert.deepEqual(snapshot(seed.dbName), before);
  // Stored data still reads back (S6 needs grades to display).
  assert.equal((await seed.db.listPeriods(seed.course.id)).length, 3);
  assert.deepEqual((await seed.db.listGrades(seed.course.id)).map((grade) => grade.value), [4]);
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
});

test("S2: isSemesterLocked reports locked only after the latest Campus corte 3 closing among the semester's courses and groups", async () => {
  const seed = await seedLocked();
  // createCourse refuses a locked semester, so the sibling is created elsewhere and moved in.
  const sibling = await seed.db.createCourse("Redes", "2026-2");
  moveToSemester(seed.dbName, sibling.id, LOCKED);
  setCampusCorte3Closes(seed.dbName, sibling.id, lockedEnd());
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
  assert.equal(await seed.db.isSemesterLocked("2099-1"), false, "a semester without courses is not locked");

  // A sibling course whose grace period ends today keeps the whole semester open (closes + 7 inclusive).
  setCampusCorte3Closes(seed.dbName, sibling.id, lastOpenEnd());
  assert.equal(await seed.db.isSemesterLocked(LOCKED), false);
  await seed.db.setCourseColor(seed.course.id, "teal");
  assert.equal(withConnection(seed.dbName, (connection) => connection.prepare("SELECT color FROM courses WHERE id = ?").get(seed.course.id).color), "teal");

  // Unreadable corte 3 dates do not count: the valid locked one decides.
  setCampusCorte3Closes(seed.dbName, sibling.id, "31/12/2099");
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
  setCampusCorte3Closes(seed.dbName, sibling.id, "2099-02-30");
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);

  // A second synced group of the same course whose grace ends today: the latest closing among groups decides.
  setCampusCorte3Closes(seed.dbName, seed.course.id, lastOpenEnd(), "k-second");
  assert.equal(await seed.db.isSemesterLocked(LOCKED), false);
});

test("S2: a course on the last day of its grace period (corte 3 end + 7) is still editable", async () => {
  const dbName = "open-last-day.db";
  const db = await openDb(dbName);
  const course = await db.createCourse("Hoy", "2026-2");
  const periods = await db.listPeriods(course.id);
  setCampusCorte3Closes(dbName, course.id, lastOpenEnd());

  await db.updatePeriod({ ...periods[0], activityPercent: 30, examPercent: 70 });

  assert.equal(await db.isSemesterLocked("2026-2"), false);
  assert.deepEqual((await db.listPeriods(course.id)).map((period) => period.activityPercent), [30, 40, 40]);
});

test("S3: a locked semester stays locked; other semesters remain editable", async () => {
  const seed = await seedLocked();
  const open = await seed.db.createCourse("Abierto", "2026-2");
  await seed.db.listPeriods(open.id);

  await seed.db.setCourseColor(open.id, "pink");
  await seed.db.createStudent(studentDraft(open.id, 9));

  assert.equal(await seed.db.isSemesterLocked("2026-2"), false);
  assert.equal(await seed.db.isSemesterLocked(LOCKED), true);
  assert.equal((await rejectionOf(seed.db.setPeriodClosed(seed.periods[0].id, false)))?.message, MESSAGE);
});

const campusGroup = (key, closes) => ({ key, program: "Ingeniería", group: `Grupo ${key}`, schedule: "", room: "", moduleInfo: { periods: [{ period: 3, opens: null, closes }], components: [] } });
const createAction = (semester, groups, toAdd = []) => ({ kind: "create", campusGroups: groups, groupKeys: groups.map((g) => g.key), courseName: "Curso del Campus", semester, toAdd, skipped: [], periodImports: [], periodSkips: [] });
const addSyncAction = (course, groups, toAdd = []) => ({ kind: "add", campusGroups: groups, groupKeys: groups.map((g) => g.key), courseId: course.id, courseName: course.name, toAdd, skipped: [], notInCampus: [], periodImports: [], periodSkips: [] });

// Runs a call that must be refused by the lock and checks it wrote nothing and took no backup.
async function assertRejectedUnchanged(dbName, call, message = MESSAGE) {
  const before = snapshot(dbName);
  const backupsBefore = backups;
  const error = await rejectionOf(call());
  assert.equal(error?.message, message);
  assert.deepEqual(snapshot(dbName), before);
  assert.equal(backups, backupsBefore);
}

// L9: a sync into a still-open semester imports everything, then stores its Campus dates last.
const importCorte1 = (code) => [{ period: 1, grades: [{ code, value: 4.5 }] }];
const named = (action, courseName) => ({ ...action, courseName });

test("S5, L9: a late create sync imports its students and corte grades, then the semester is locked", async () => {
  const dbName = "sync-create-late.db";
  const db = await openDb(dbName);

  const results = await db.applyCourseSync([{ ...createAction(LOCKED, [campusGroup("k1", lockedEnd())], [studentDraft("", 1), studentDraft("", 2)]), periodImports: importCorte1("1") }]);

  assert.deepEqual(results.map(({ added, failed, imported, importSkipped }) => ({ added, failed, imported, importSkipped })), [{ added: 2, failed: [], imported: [{ period: 1, grades: 1 }], importSkipped: [] }]);
  const [course] = await db.listCourses();
  assert.equal(course.students, 2);
  assert.deepEqual((await db.listGrades(course.id)).map((grade) => grade.value), [4.5]);
  assert.deepEqual((await db.listCampusModuleInfo()).map((info) => info.periods), [[{ period: 3, opens: null, closes: lockedEnd() }]]);
  assert.equal(await db.isSemesterLocked(LOCKED), true);
  await assertRejectedUnchanged(dbName, () => db.createStudent(studentDraft(course.id, 3)));
  await assertRejectedUnchanged(dbName, () => db.deleteCourse(course.id));
});

test("S5, L9: a late add sync to an open course imports, then the semester is locked", async () => {
  // Without stored dates, and replacing a stored open date of the same group with a late one.
  for (const storedOpen of [false, true]) {
    const dbName = `sync-add-late-${storedOpen}.db`;
    const db = await openDb(dbName);
    const course = await db.createCourse("Sin fechas", LOCKED);
    await db.listPeriods(course.id);
    if (storedOpen) setCampusCorte3Closes(dbName, course.id, lastOpenEnd(), "k1");

    const [result] = await db.applyCourseSync([{ ...addSyncAction(course, [campusGroup("k1", lockedEnd())], [studentDraft(course.id, 1)]), periodImports: importCorte1("1") }]);

    assert.deepEqual({ added: result.added, failed: result.failed, imported: result.imported }, { added: 1, failed: [], imported: [{ period: 1, grades: 1 }] });
    assert.equal(await db.isSemesterLocked(LOCKED), true);
    await assertRejectedUnchanged(dbName, () => db.setCourseColor(course.id, "teal"));
  }
});

for (const order of [["late", "recent"], ["recent", "late"]]) {
  const closes = { late: lockedEnd, recent: lastOpenEnd };

  test(`S5, L9: creates with ${order.join(" then ")} corte 3 dates add every student and leave the semester open`, async () => {
    const dbName = `sync-mixed-create-${order.join("-")}.db`;
    const db = await openDb(dbName);

    const results = await db.applyCourseSync(order.map((kind, index) => named(createAction(LOCKED, [campusGroup(`k-${kind}`, closes[kind]())], [studentDraft("", index + 1)]), `Curso ${kind}`)));

    assert.deepEqual(results.map(({ courseName, added, failed }) => ({ courseName, added, failed })), order.map((kind) => ({ courseName: `Curso ${kind}`, added: 1, failed: [] })));
    assert.deepEqual((await db.listCourses()).map((course) => course.students), [1, 1]);
    assert.equal(await db.isSemesterLocked(LOCKED), false, "the recent date keeps the semester open");
  });

  test(`S5, L9: adds with ${order.join(" then ")} corte 3 dates add every student and leave the semester open`, async () => {
    const dbName = `sync-mixed-add-${order.join("-")}.db`;
    const db = await openDb(dbName);
    const courses = { late: await db.createCourse("Curso late", LOCKED), recent: await db.createCourse("Curso recent", LOCKED) };

    const results = await db.applyCourseSync(order.map((kind, index) => addSyncAction(courses[kind], [campusGroup(`k-${kind}`, closes[kind]())], [studentDraft(courses[kind].id, index + 1)])));

    assert.deepEqual(results.map(({ courseName, added, failed }) => ({ courseName, added, failed })), order.map((kind) => ({ courseName: `Curso ${kind}`, added: 1, failed: [] })));
    assert.deepEqual((await db.listCourses()).map((course) => course.students), [1, 1]);
    assert.equal(await db.isSemesterLocked(LOCKED), false, "the recent date keeps the semester open");
  });
}

test("S3: a sync bringing a later corte 3 date cannot reopen a locked semester", async () => {
  const seed = await seedLocked();
  await assertRejectedUnchanged(seed.dbName, () => seed.db.applyCourseSync([createAction(LOCKED, [campusGroup("k9", "2099-12-01")])]));
  await assertRejectedUnchanged(seed.dbName, () => seed.db.applyCourseSync([addSyncAction(seed.course, [campusGroup("k-lock", "2099-12-01")])]));
});

test("S5: a sibling course without Campus dates in a locked semester is locked too", async () => {
  const seed = await seedLocked();
  const sibling = await seed.db.createCourse("Sin Campus", "2026-2");
  await seed.db.listPeriods(sibling.id);
  moveToSemester(seed.dbName, sibling.id, LOCKED);

  await assertRejectedUnchanged(seed.dbName, () => seed.db.createStudent(studentDraft(sibling.id, 5)));
  await assertRejectedUnchanged(seed.dbName, () => seed.db.setCourseColor(sibling.id, "teal"));
  await assertRejectedUnchanged(seed.dbName, () => seed.db.deleteCourse(sibling.id));
});

test("S2: garbage period_dates JSON does not lock", async () => {
  const dbName = "garbage-dates.db";
  const db = await openDb(dbName);
  const course = await db.createCourse("Basura", LOCKED);
  withConnection(dbName, (connection) => {
    for (const [key, periodDates] of [["k1", "not json"], ["k2", "{\"period\":3}"], ["k3", `[{"period":3,"opens":null,"closes":"${lockedEnd()}x"}]`]]) {
      connection.prepare("INSERT INTO campus_course_groups (course_id, campus_key, program, group_name, schedule, room) VALUES (?, ?, 'Ingeniería', ?, '', '')").run(course.id, key, key);
      connection.prepare("INSERT INTO campus_group_module_info (course_id, campus_key, period_dates, module_components) VALUES (?, ?, ?, '[]')").run(course.id, key, periodDates);
    }
  });

  assert.equal(await db.isSemesterLocked(LOCKED), false);
  await db.setCourseColor(course.id, "pink");
  assert.equal((await db.listCourses())[0].color, "pink");
});

test("S5: createGradeItem with an open course id but a locked semester's period is rejected", async () => {
  const seed = await seedLocked();
  const open = await seed.db.createCourse("Abierto", "2026-2");
  await seed.db.listPeriods(open.id);

  await assertRejectedUnchanged(seed.dbName, () => seed.db.createGradeItem(open.id, seed.periods[0].id, "Taller"));
});

test("S5, L9: when a later action throws, the completed actions keep their students and Campus dates; the failing one stores no dates", async () => {
  const dbName = "sync-throws.db";
  const db = await openDb(dbName);
  const first = await db.createCourse("Curso A", "2026-2");
  const second = await db.createCourse("Curso B", "2026-2");
  // The second action's second group has no group name, so storing its Campus metadata throws mid-action.
  const broken = { ...campusGroup("k-b2", "2099-12-01"), group: null };

  const error = await rejectionOf(db.applyCourseSync([
    addSyncAction(first, [campusGroup("k-a", "2099-12-01")], [studentDraft(first.id, 1)]),
    addSyncAction(second, [campusGroup("k-b1", "2099-12-01"), broken], [studentDraft(second.id, 2)]),
  ]));

  assert.match(error?.message ?? "", /NOT NULL constraint failed: campus_course_groups\.group_name/);
  assert.deepEqual((await db.listCourses()).map(({ name, students }) => ({ name, students })), [{ name: "Curso A", students: 1 }, { name: "Curso B", students: 0 }]);
  assert.deepEqual((await db.listCampusModuleInfo()).map(({ courseId, key, periods }) => ({ courseId, key, periods })), [{ courseId: first.id, key: "k-a", periods: [{ period: 3, opens: null, closes: "2099-12-01" }] }]);
  assert.deepEqual(withConnection(dbName, (connection) => connection.prepare("SELECT campus_key AS key FROM campus_group_module_info ORDER BY campus_key").all().map((row) => row.key)), ["k-a"]);
});

test("restore is not a course mutation: exportBackup still works for a locked semester", async () => {
  const seed = await seedLocked();
  await seed.db.exportBackup(join(tempDir, "export-locked.db"));
  const exported = new DatabaseSync(join(tempDir, "export-locked.db"));
  try {
    assert.equal(Number(exported.prepare("SELECT COUNT(*) AS n FROM courses WHERE semester = ?").get(LOCKED).n), 1);
  } finally {
    exported.close();
  }
});
