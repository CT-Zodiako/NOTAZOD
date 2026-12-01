import Database from "@tauri-apps/plugin-sql";
import { invoke } from "@tauri-apps/api/core";
import type { CampusGroupMetadata, ExistingCourse, SyncAction } from "./campusSync";
import { decodeModuleInfo, encodeModuleInfo, type CampusModuleComponent, type CampusPeriodDates } from "./campusModuleInfo.ts";
import { isSemesterLockedOn, semesterLockedMessage } from "./semesterLock.ts";
import { localIsoDate } from "./moduleInfo.ts";
import { applyCorrection, isAttendanceState, isValidSessionHours, isValidStartTime, parseSessionDate, type AttendanceAction, type AttendanceCorrection, type AttendanceState } from "./attendance.ts";

// Palette keys a course color may take (S11, S13), in palette order; App maps each one to a design token.
export const COURSE_COLORS = ["primary", "pink", "warning", "focus", "brown", "olive", "passing", "teal", "blue", "indigo", "pending", "locked"] as const;
export type CourseColor = (typeof COURSE_COLORS)[number];
export const DEFAULT_COURSE_COLOR: CourseColor = "primary";

export function isCourseColor(value: unknown): value is CourseColor {
  return typeof value === "string" && (COURSE_COLORS as readonly string[]).includes(value);
}

export type Course = {
  id: string;
  name: string;
  semester: string;
  students: number;
  color: CourseColor;
  campusGroups?: CampusGroupMetadata[];
};

export type Student = {
  id: string;
  courseId: string;
  fullName: string;
  code: string;
  documentId: string;
  institutionalEmail: string;
  personalEmail: string;
};

export type Period = { id: string; courseId: string; number: number; start: string; end: string; activityPercent: number; examPercent: number; closed: number };
export type GradeItem = { id: string; courseId: string; periodId: string; name: string; isExam: number; sortOrder: number };
export type Grade = { studentId: string; itemId: string; value: number; pending: number };
export type GradeHistoryEntry = {
  id: string;
  studentId: string;
  itemId: string;
  previousValue: number | null;
  previousPending: number | null;
  newValue: number | null;
  newPending: number | null;
  action: "save" | "delete";
  createdAt: string;
  undone: number;
};
export type Group = { id: string; periodId: string; name: string; sortOrder: number };
export type GroupMembership = { groupId: string; studentId: string };
export type AttendanceSession = { id: string; courseId: string; date: string; startTime: string; hours: number; createdAt: string; absentStudents: number; absentHours: number };
export type AttendanceMark = { studentId: string; hour: number; state: AttendanceState };
export type AttendanceTotal = { studentId: string; absentHours: number; justifiedHours: number; recordedHours: number };
export type AttendanceHistoryEntry = { id: string; sessionId: string; studentId: string; changedAt: string; action: AttendanceAction; motive: string | null; beforeStates: AttendanceState[]; afterStates: AttendanceState[] };

let connection: Database | null = null;

function resolveDatabaseName() {
  if (import.meta.env.MODE === "staging") {
    return "notazod-test.db";
  }
  return import.meta.env.VITE_NOTAZOD_DB_NAME || "notazod-dev.db";
}

async function getDatabase() {
  connection ??= await Database.load(`sqlite:${resolveDatabaseName()}`);
  return connection;
}

export type RestoreError = { fatal: boolean; message: string; backupPath?: string };

function isRestoreError(error: unknown): error is RestoreError {
  return typeof error === "object" && error !== null && "fatal" in error && "message" in error;
}

export async function stageRestore(sourcePath: string): Promise<void> {
  await invoke("stage_restore", { dbName: resolveDatabaseName(), sourcePath });
}

export async function applyPendingRestore(): Promise<boolean> {
  return invoke<boolean>("apply_pending_restore", { dbName: resolveDatabaseName() });
}

// A fatal restore failure means the active database file could not be confirmed
// present after a rollback attempt. Opening the database layer in that state would
// let SQLite silently create a new empty file in place of the lost data, so callers
// must stop before `getDatabase()` and surface the error instead of swallowing it.
export async function initDatabase() {
  try {
    await applyPendingRestore();
  } catch (error) {
    if (isRestoreError(error) && error.fatal) {
      throw error;
    }
    console.error("Pending restore failed; current database kept active, pending restore retained for retry", error);
  }
  const db = await getDatabase();
  // WAL keeps readers from blocking writers across the plugin's connection pool. It is stored in the
  // file, and a database copied with VACUUM INTO comes back in rollback mode, so set it on every start.
  await db.execute("PRAGMA journal_mode = WAL");
  await db.execute(`
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      semester TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(name, semester)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS campus_course_groups (
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      campus_key TEXT NOT NULL,
      program TEXT NOT NULL,
      group_name TEXT NOT NULL,
      schedule TEXT NOT NULL,
      room TEXT NOT NULL,
      PRIMARY KEY (course_id, campus_key)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY NOT NULL,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      full_name TEXT NOT NULL,
      code TEXT NOT NULL,
      document_id TEXT NOT NULL,
      institutional_email TEXT NOT NULL,
      personal_email TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE(course_id, code),
      UNIQUE(course_id, document_id),
      UNIQUE(course_id, institutional_email),
      UNIQUE(course_id, personal_email)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS periods (
      id TEXT PRIMARY KEY NOT NULL,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      number INTEGER NOT NULL,
      start TEXT NOT NULL,
      end TEXT NOT NULL,
      activity_percent INTEGER NOT NULL DEFAULT 40,
      exam_percent INTEGER NOT NULL DEFAULT 60,
      closed INTEGER NOT NULL DEFAULT 0,
      UNIQUE(course_id, number)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS grade_items (
      id TEXT PRIMARY KEY NOT NULL,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      period_id TEXT REFERENCES periods(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      is_exam INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
  `);
  try { await db.execute("ALTER TABLE students ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0"); } catch { /* existing schema already migrated */ }
  await db.execute("UPDATE students SET sort_order = rowid WHERE sort_order = 0");
  try { await db.execute("ALTER TABLE periods ADD COLUMN closed INTEGER NOT NULL DEFAULT 0"); } catch { /* existing schema already migrated */ }
  try { await db.execute("ALTER TABLE grade_items ADD COLUMN period_id TEXT REFERENCES periods(id) ON DELETE CASCADE"); } catch { /* existing schema already migrated */ }
  try { await db.execute("ALTER TABLE courses ADD COLUMN color TEXT"); } catch { /* existing schema already migrated */ }
  await db.execute(`
    CREATE TABLE IF NOT EXISTS grades (
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES grade_items(id) ON DELETE CASCADE,
      value REAL NOT NULL,
      pending INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (student_id, item_id)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS groups (
      id TEXT PRIMARY KEY NOT NULL,
      period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      UNIQUE(period_id, name)
    );
  `);
  await db.execute(`
    CREATE TABLE IF NOT EXISTS group_members (
      period_id TEXT NOT NULL REFERENCES periods(id) ON DELETE CASCADE,
      group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      PRIMARY KEY (period_id, student_id)
    );
  `);
  await db.execute("CREATE INDEX IF NOT EXISTS idx_group_members_group ON group_members (group_id)");
  await db.execute(`
    CREATE TABLE IF NOT EXISTS grade_history (
      id TEXT PRIMARY KEY NOT NULL,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      item_id TEXT NOT NULL REFERENCES grade_items(id) ON DELETE CASCADE,
      previous_value REAL,
      previous_pending INTEGER,
      new_value REAL,
      new_pending INTEGER,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      undone INTEGER NOT NULL DEFAULT 0
    );
  `);
  await db.execute("CREATE INDEX IF NOT EXISTS idx_grade_history_pair ON grade_history (student_id, item_id)");
  await createAttendanceSchema(db);
  // Campus module info per synced group (JSON, see campusModuleInfo.ts): a new table, so existing rows
  // and tables stay as they are. A row exists only once a sync has read the group's grading form.
  await db.execute(`
    CREATE TABLE IF NOT EXISTS campus_group_module_info (
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      campus_key TEXT NOT NULL,
      period_dates TEXT NOT NULL,
      module_components TEXT NOT NULL,
      PRIMARY KEY (course_id, campus_key)
    );
  `);
}

// Attendance (S2, S5, S7): new tables only. Times are stored as ISO UTC text.
async function createAttendanceSchema(db: Database) {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      hours INTEGER NOT NULL CHECK (hours BETWEEN 1 AND 6),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  await db.execute("CREATE INDEX IF NOT EXISTS idx_attendance_sessions_course ON attendance_sessions (course_id, date)");
  await db.execute(`
    CREATE TABLE IF NOT EXISTS attendance_marks (
      session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      hour INTEGER NOT NULL CHECK (hour BETWEEN 1 AND 6),
      state TEXT NOT NULL CHECK (state IN ('present', 'absent', 'justified')),
      PRIMARY KEY (session_id, student_id, hour)
    );
  `);
  await db.execute("CREATE INDEX IF NOT EXISTS idx_attendance_marks_student ON attendance_marks (student_id)");
  await db.execute(ATTENDANCE_HISTORY_TABLE);
  await migrateAttendanceHistory(db);
  await db.execute(ATTENDANCE_HISTORY_INDEX);
  // The plugin cannot hold a transaction across execute() calls, so a roll call is one INSERT into this
  // view: its trigger writes the session and every mark ({ studentId: [state per hour] }) in that statement.
  await db.execute("CREATE VIEW IF NOT EXISTS attendance_roll_calls AS SELECT id AS session_id, course_id, date, start_time, hours, NULL AS marks FROM attendance_sessions WHERE 0");
  await db.execute(`
    CREATE TRIGGER IF NOT EXISTS attendance_roll_calls_insert INSTEAD OF INSERT ON attendance_roll_calls
    BEGIN
      SELECT RAISE(ABORT, 'Roll call does not match the session') WHERE EXISTS (
        SELECT 1 FROM json_each(NEW.marks) s
        WHERE json_array_length(s.value) <> NEW.hours
          OR NOT EXISTS (SELECT 1 FROM students WHERE id = s.key AND course_id = NEW.course_id)
      );
      INSERT INTO attendance_sessions (id, course_id, date, start_time, hours) VALUES (NEW.session_id, NEW.course_id, NEW.date, NEW.start_time, NEW.hours);
      INSERT INTO attendance_marks (session_id, student_id, hour, state)
        SELECT NEW.session_id, s.key, h.key + 1, h.value FROM json_each(NEW.marks) s, json_each(s.value) h;
    END
  `);
  await db.execute(ATTENDANCE_HISTORY_APPLY);
  await db.execute(ATTENDANCE_HISTORY_IMMUTABLE);
}

const ATTENDANCE_HISTORY_TABLE = `
    CREATE TABLE IF NOT EXISTS attendance_history (
      id TEXT PRIMARY KEY NOT NULL,
      session_id TEXT NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
      action TEXT NOT NULL CHECK (action IN ('late', 'excuse', 'present', 'edit')),
      motive TEXT,
      before_states TEXT NOT NULL,
      after_states TEXT NOT NULL
    )`;
const ATTENDANCE_HISTORY_INDEX = "CREATE INDEX IF NOT EXISTS idx_attendance_history_pair ON attendance_history (session_id, student_id)";
// Likewise a correction is one INSERT into the history: its trigger applies after_states to the marks,
// and aborts when the marks no longer match before_states (changed since they were read).
const ATTENDANCE_HISTORY_APPLY = `
    CREATE TRIGGER IF NOT EXISTS attendance_history_apply AFTER INSERT ON attendance_history
    BEGIN
      SELECT RAISE(ABORT, 'Attendance changed since it was read') WHERE NEW.before_states IS NOT (
        SELECT json_group_array(state) FROM (SELECT state FROM attendance_marks WHERE session_id = NEW.session_id AND student_id = NEW.student_id ORDER BY hour)
      );
      UPDATE attendance_marks SET state = json_extract(NEW.after_states, '$[' || (hour - 1) || ']')
        WHERE session_id = NEW.session_id AND student_id = NEW.student_id;
    END`;
const ATTENDANCE_HISTORY_IMMUTABLE = `
    CREATE TRIGGER IF NOT EXISTS attendance_history_immutable BEFORE UPDATE ON attendance_history
    BEGIN
      SELECT RAISE(ABORT, 'Attendance history cannot be changed');
    END`;

// S8: a history table created before the "edit" action only accepts late/excuse/present. SQLite cannot
// alter a CHECK, so the table is rebuilt with the new one, keeping every row (and its rowid, which orders
// the history), its index and its triggers. The plugin cannot hold a transaction across execute() calls,
// so the whole rebuild is one multi-statement execute(): it commits completely or not at all. Renaming
// the old table first moves its triggers with it, so copying the rows does not re-apply them.
async function migrateAttendanceHistory(db: Database) {
  const table = await db.select<{ sql: string }[]>("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'attendance_history'");
  if (!table[0] || table[0].sql.includes("'edit'")) return;
  try {
    await db.execute(`BEGIN IMMEDIATE;
      ALTER TABLE attendance_history RENAME TO attendance_history_old;
      ${ATTENDANCE_HISTORY_TABLE};
      INSERT INTO attendance_history (rowid, id, session_id, student_id, changed_at, action, motive, before_states, after_states)
        SELECT rowid, id, session_id, student_id, changed_at, action, motive, before_states, after_states FROM attendance_history_old ORDER BY rowid;
      DROP TABLE attendance_history_old;
      ${ATTENDANCE_HISTORY_INDEX};
      ${ATTENDANCE_HISTORY_APPLY};
      ${ATTENDANCE_HISTORY_IMMUTABLE};
      COMMIT;`);
  } catch (error) {
    // A failed statement leaves the transaction open on that connection; roll it back (no-op elsewhere).
    try { await db.execute("ROLLBACK"); } catch { /* no transaction open on this connection */ }
    throw error;
  }
}

export async function listCourses(): Promise<Course[]> {
  const db = await getDatabase();
  const courses = await db.select<(Omit<Course, "color"> & { color: string | null })[]>(`
    SELECT c.id, c.name, c.semester, c.color, COUNT(s.id) AS students
    FROM courses c
    LEFT JOIN students s ON s.course_id = c.id
    GROUP BY c.id
    ORDER BY c.name COLLATE NOCASE
  `);
  const groups = await db.select<(CampusGroupMetadata & { courseId: string })[]>(`SELECT course_id AS courseId, campus_key AS key, program, group_name AS "group", schedule, room FROM campus_course_groups ORDER BY group_name`);
  return courses.map((course) => ({
    ...course,
    color: isCourseColor(course.color) ? course.color : DEFAULT_COURSE_COLOR,
    campusGroups: groups.filter((group) => group.courseId === course.id),
  }));
}

// S2, S3: a semester's lock, from the Campus corte 3 closing date of every synced group of its courses (the
// dates the home screen shows, same rows as listCampusModuleInfo) and the local today. periods.end is an
// internal default and is not used (L8). Read only.
// `incoming` projects a sync: its groups' dates replace the stored ones of the same (course, Campus key), as
// applyCourseSync writes them; courseId is null for a course the sync creates.
type IncomingCampusDates = { courseId: string | null; key: string; periodDates: string };
const corte3Closes = (periodDates: string | null) => decodeModuleInfo(periodDates, null).periods.filter((period) => period.period === 3).map((period) => period.closes);

async function semesterLocked(db: Database, semester: string, incoming: IncomingCampusDates[] = []) {
  const rows = await db.select<{ courseId: string; key: string; periodDates: string | null }[]>(`
    SELECT m.course_id AS courseId, m.campus_key AS key, m.period_dates AS periodDates
    FROM campus_group_module_info m
    JOIN campus_course_groups g ON g.course_id = m.course_id AND g.campus_key = m.campus_key
    JOIN courses c ON c.id = m.course_id
    WHERE c.semester = $1
  `, [semester]);
  const kept = rows.filter((row) => !incoming.some((group) => group.courseId === row.courseId && group.key === row.key));
  const closes = [...kept, ...incoming].flatMap((row) => corte3Closes(row.periodDates));
  return isSemesterLockedOn(closes, localIsoDate(new Date()));
}

export async function isSemesterLocked(semester: string): Promise<boolean> {
  return semesterLocked(await getDatabase(), semester);
}

async function assertSemesterOpen(db: Database, semester: string) {
  if (await semesterLocked(db, semester)) throw new Error(semesterLockedMessage(semester));
}

// The course a row belongs to, by the id of that row. An unknown id resolves to no course, so the
// caller's own "not found" handling still applies.
const COURSE_OF = {
  course: "$1",
  period: "SELECT course_id FROM periods WHERE id = $1",
  item: "SELECT course_id FROM grade_items WHERE id = $1",
  group: "SELECT p.course_id FROM groups g JOIN periods p ON p.id = g.period_id WHERE g.id = $1",
  session: "SELECT course_id FROM attendance_sessions WHERE id = $1",
} as const;

// S5: the semester of the row's course when that semester is locked, otherwise null.
async function lockedSemesterOf(db: Database, of: keyof typeof COURSE_OF, id: string): Promise<string | null> {
  const rows = await db.select<{ semester: string }[]>(`SELECT semester FROM courses WHERE id = (${COURSE_OF[of]})`, [id]);
  return rows[0] && (await semesterLocked(db, rows[0].semester)) ? rows[0].semester : null;
}

// S5: every mutation of a course's data calls this before its first write (and before any backup).
async function assertCourseEditable(db: Database, of: keyof typeof COURSE_OF, id: string) {
  const semester = await lockedSemesterOf(db, of, id);
  if (semester !== null) throw new Error(semesterLockedMessage(semester));
}

export async function createCourse(name: string, semester: string): Promise<Course> {
  const db = await getDatabase();
  await assertSemesterOpen(db, semester);
  const id = crypto.randomUUID();
  await db.execute("INSERT INTO courses (id, name, semester) VALUES ($1, $2, $3)", [id, name, semester]);
  return { id, name, semester, students: 0, color: DEFAULT_COURSE_COLOR };
}

// Validates before touching the database, so a rejected color never writes.
export async function setCourseColor(courseId: string, color: string) {
  if (!isCourseColor(color)) throw new Error(`Invalid course color: ${color}`);
  const db = await getDatabase();
  await assertCourseEditable(db, "course", courseId);
  const result = await db.execute("UPDATE courses SET color = $1 WHERE id = $2", [color, courseId]);
  if (result.rowsAffected !== 1) throw new Error("Course not found");
}

async function resolveBackupPath(): Promise<string> {
  return invoke<string>("resolve_backup_path");
}

async function createInternalBackup(db: Database) {
  const backupPath = await resolveBackupPath();
  await db.execute("VACUUM INTO $1", [backupPath]);
}

export async function exportBackup(destinationPath: string) {
  const db = await getDatabase();
  await db.execute("VACUUM INTO $1", [destinationPath]);
}

// Every foreign key a course deletion must cascade through, as "table.column -> parent".
const COURSE_CASCADE_KEYS = [
  "campus_course_groups.course_id -> courses",
  "campus_group_module_info.course_id -> courses",
  "students.course_id -> courses",
  "periods.course_id -> courses",
  "grade_items.course_id -> courses",
  "grade_items.period_id -> periods",
  "grades.student_id -> students",
  "grades.item_id -> grade_items",
  "groups.period_id -> periods",
  "group_members.period_id -> periods",
  "group_members.group_id -> groups",
  "group_members.student_id -> students",
  "grade_history.student_id -> students",
  "grade_history.item_id -> grade_items",
  "attendance_sessions.course_id -> courses",
  "attendance_marks.session_id -> attendance_sessions",
  "attendance_marks.student_id -> students",
  "attendance_history.session_id -> attendance_sessions",
  "attendance_history.student_id -> students",
];

// Every foreign key an activity deletion must cascade through.
const GRADE_ITEM_CASCADE_KEYS = [
  "grades.item_id -> grade_items",
  "grade_history.item_id -> grade_items",
];

// The plugin runs each execute() on any pooled connection, so BEGIN/COMMIT across calls is not a
// transaction. A single DELETE is atomic on its own, but only removes the child rows if every key
// cascades and foreign keys are enforced (sqlx turns them on for each pooled connection).
async function assertCascades(db: Database, keys: string[], target: string) {
  const rows = await db.select<{ key: string; onDelete: string; enforced: number }[]>(`
    SELECT m.name || '.' || f."from" || ' -> ' || f."table" AS key, f.on_delete AS onDelete,
      (SELECT foreign_keys FROM pragma_foreign_keys) AS enforced
    FROM sqlite_master m JOIN pragma_foreign_key_list(m.name) f
    WHERE m.type = 'table'
  `);
  if (!rows.length || !rows[0].enforced) throw new Error("Foreign keys are not enforced");
  const missing = keys.filter((key) => !rows.some((row) => row.key === key && row.onDelete === "CASCADE"));
  if (missing.length) throw new Error(`Database schema does not cascade ${target} deletion: ${missing.join(", ")}`);
}

export async function deleteCourse(courseId: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "course", courseId);
  await assertCascades(db, COURSE_CASCADE_KEYS, "course");
  await createInternalBackup(db);
  const result = await db.execute("DELETE FROM courses WHERE id = $1", [courseId]);
  if (result.rowsAffected !== 1) throw new Error("Course not found");
}

export async function listStudents(courseId: string): Promise<Student[]> {
  const db = await getDatabase();
  return db.select<Student[]>(`
    SELECT id, course_id AS courseId, full_name AS fullName, code,
      document_id AS documentId, institutional_email AS institutionalEmail,
      personal_email AS personalEmail, sort_order AS sortOrder
    FROM students WHERE course_id = $1 ORDER BY sort_order, rowid
  `, [courseId]);
}

export async function createStudent(student: Omit<Student, "id">): Promise<Student> {
  const db = await getDatabase();
  await assertCourseEditable(db, "course", student.courseId);
  const id = crypto.randomUUID();
  const order = await db.select<{ sortOrder: number }[]>("SELECT COALESCE(MAX(sort_order), 0) + 1 AS sortOrder FROM students WHERE course_id = $1", [student.courseId]);
  const sortOrder = order[0]?.sortOrder ?? 1;
  await db.execute(`
    INSERT INTO students (id, course_id, full_name, code, document_id, institutional_email, personal_email, sort_order)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
  `, [id, student.courseId, student.fullName, student.code, student.documentId, student.institutionalEmail, student.personalEmail, sortOrder]);
  return { ...student, id };
}

function addDays(date: Date, days: number) { const copy = new Date(date); copy.setDate(copy.getDate() + days); return copy.toISOString().slice(0, 10); }

export async function listPeriods(courseId: string): Promise<Period[]> {
  const db = await getDatabase();
  let periods = await db.select<Period[]>("SELECT id, course_id AS courseId, number, start, end, activity_percent AS activityPercent, exam_percent AS examPercent, closed FROM periods WHERE course_id = $1 ORDER BY number", [courseId]);
  if (periods.length === 3) return periods;
  const today = new Date();
  const defaults = [
    { number: 1, start: addDays(today, 0), end: addDays(today, 30) },
    { number: 2, start: addDays(today, 31), end: addDays(today, 60) },
    { number: 3, start: addDays(today, 61), end: addDays(today, 90) },
  ];
  for (const period of defaults) {
    const id = crypto.randomUUID();
    await db.execute("INSERT OR IGNORE INTO periods (id, course_id, number, start, end, activity_percent, exam_percent) VALUES ($1, $2, $3, $4, $5, 40, 60)", [id, courseId, period.number, period.start, period.end]);
  }
  periods = await db.select<Period[]>("SELECT id, course_id AS courseId, number, start, end, activity_percent AS activityPercent, exam_percent AS examPercent, closed FROM periods WHERE course_id = $1 ORDER BY number", [courseId]);
  return periods;
}

export async function updatePeriod(period: Period) {
  const db = await getDatabase();
  await assertCourseEditable(db, "period", period.id);
  const current = await db.select<{ closed: number }[]>("SELECT closed FROM periods WHERE id = $1", [period.id]);
  if (current[0]?.closed) throw new Error("Period is closed");
  await db.execute("UPDATE periods SET activity_percent = $1, exam_percent = $2 WHERE id = $3 AND closed = 0", [period.activityPercent, period.examPercent, period.id]);
}

export async function setPeriodClosed(periodId: string, closed: boolean) {
  const db = await getDatabase();
  await assertCourseEditable(db, "period", periodId);
  await db.execute("UPDATE periods SET closed = $1 WHERE id = $2", [closed ? 1 : 0, periodId]);
}

export async function renameGradeItem(itemId: string, name: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "item", itemId);
  const period = await db.select<{ closed: number }[]>("SELECT p.closed FROM periods p JOIN grade_items i ON i.period_id = p.id WHERE i.id = $1", [itemId]);
  if (period[0]?.closed) throw new Error("Period is closed");
  await db.execute("UPDATE grade_items SET name = $1 WHERE id = $2", [name, itemId]);
}

async function assertGradeItemDeletable(db: Database, itemId: string) {
  const item = await db.select<{ periodId: string | null; isExam: number }[]>("SELECT period_id AS periodId, is_exam AS isExam FROM grade_items WHERE id = $1", [itemId]);
  if (!item[0]) throw new Error("Grade item not found");
  if (item[0].isExam) throw new Error("Exam items cannot be deleted");
  if (item[0].periodId) await assertPeriodOpen(db, item[0].periodId);
}

// One DELETE that cascades to grades and history, so a failure anywhere rolls back the whole
// statement. The exam and closed-period guards are repeated in the WHERE clause because the
// period can be closed between the checks and the delete.
export async function deleteGradeItem(itemId: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "item", itemId);
  await assertGradeItemDeletable(db, itemId);
  await assertCascades(db, GRADE_ITEM_CASCADE_KEYS, "activity");
  await createInternalBackup(db);
  const result = await db.execute(`
    DELETE FROM grade_items WHERE id = $1 AND is_exam = 0
      AND NOT EXISTS (SELECT 1 FROM periods p WHERE p.id = grade_items.period_id AND p.closed <> 0)
  `, [itemId]);
  if (result.rowsAffected === 1) return;
  await assertGradeItemDeletable(db, itemId);
  throw new Error("Grade item was not deleted");
}

export async function createGradeItem(courseId: string, periodId: string, name: string, isExam = 0): Promise<GradeItem> {
  const db = await getDatabase();
  await assertCourseEditable(db, "course", courseId);
  await assertCourseEditable(db, "period", periodId);
  const period = await db.select<{ closed: number }[]>("SELECT closed FROM periods WHERE id = $1", [periodId]);
  if (period[0]?.closed) throw new Error("Period is closed");
  const id = crypto.randomUUID();
  const current = await db.select<{ sortOrder: number }[]>("SELECT COALESCE(MAX(sort_order), 0) AS sortOrder FROM grade_items WHERE period_id = $1", [periodId]);
  const item = { id, courseId, periodId, name, isExam, sortOrder: (current[0]?.sortOrder ?? 0) + 1 };
  await db.execute("INSERT INTO grade_items (id, course_id, period_id, name, is_exam, sort_order) VALUES ($1, $2, $3, $4, $5, $6)", [id, courseId, periodId, name, isExam, item.sortOrder]);
  return item;
}

export async function listGradeItems(courseId: string, periodId?: string): Promise<GradeItem[]> {
  const db = await getDatabase();
  const periods = await listPeriods(courseId);
  const selectedPeriod = periodId ?? periods[0].id;
  await db.execute("UPDATE grade_items SET period_id = $1 WHERE course_id = $2 AND period_id IS NULL", [periods[0].id, courseId]);
  const items = await db.select<GradeItem[]>("SELECT id, course_id AS courseId, period_id AS periodId, name, is_exam AS isExam, sort_order AS sortOrder FROM grade_items WHERE course_id = $1 AND period_id = $2 ORDER BY is_exam, sort_order, name", [courseId, selectedPeriod]);
  // A locked semester reads as stored: an empty corte gets no default activities (S5).
  if (items.length || (await lockedSemesterOf(db, "course", courseId)) !== null) return items;
  const activity = { id: crypto.randomUUID(), courseId, periodId: selectedPeriod, name: "Actividad 1", isExam: 0, sortOrder: 1 };
  const exam = { id: crypto.randomUUID(), courseId, periodId: selectedPeriod, name: "Parcial", isExam: 1, sortOrder: 2 };
  await db.execute("INSERT INTO grade_items (id, course_id, period_id, name, is_exam, sort_order) VALUES ($1, $2, $3, $4, $5, $6), ($7, $8, $9, $10, $11, $12)", [activity.id, courseId, selectedPeriod, activity.name, activity.isExam, activity.sortOrder, exam.id, courseId, selectedPeriod, exam.name, exam.isExam, exam.sortOrder]);
  return [activity, exam];
}

export async function listGrades(courseId: string): Promise<Grade[]> {
  const db = await getDatabase();
  return db.select<Grade[]>("SELECT g.student_id AS studentId, g.item_id AS itemId, g.value, g.pending FROM grades g JOIN grade_items i ON i.id = g.item_id WHERE i.course_id = $1", [courseId]);
}

async function fetchGradeState(db: Database, studentId: string, itemId: string): Promise<{ value: number; pending: number } | null> {
  const rows = await db.select<{ value: number; pending: number }[]>("SELECT value, pending FROM grades WHERE student_id = $1 AND item_id = $2", [studentId, itemId]);
  return rows[0] ?? null;
}

async function recordGradeHistory(
  db: Database,
  studentId: string,
  itemId: string,
  previous: { value: number; pending: number } | null,
  next: { value: number; pending: number } | null,
  action: "save" | "delete"
) {
  await db.execute(
    `INSERT INTO grade_history (id, student_id, item_id, previous_value, previous_pending, new_value, new_pending, action)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      crypto.randomUUID(),
      studentId,
      itemId,
      previous?.value ?? null,
      previous?.pending ?? null,
      next?.value ?? null,
      next?.pending ?? null,
      action,
    ]
  );
}

export async function saveGrade(grade: Grade) {
  const db = await getDatabase();
  await assertCourseEditable(db, "item", grade.itemId);
  const period = await db.select<{ closed: number }[]>("SELECT p.closed FROM periods p JOIN grade_items i ON i.period_id = p.id WHERE i.id = $1", [grade.itemId]);
  if (period[0]?.closed) throw new Error("Period is closed");
  const previous = await fetchGradeState(db, grade.studentId, grade.itemId);
  await db.execute(`INSERT INTO grades (student_id, item_id, value, pending) VALUES ($1, $2, $3, $4)
    ON CONFLICT(student_id, item_id) DO UPDATE SET value = excluded.value, pending = excluded.pending`, [grade.studentId, grade.itemId, grade.value, grade.pending]);
  await recordGradeHistory(db, grade.studentId, grade.itemId, previous, { value: grade.value, pending: grade.pending }, "save");
}

export async function deleteGrade(studentId: string, itemId: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "item", itemId);
  const period = await db.select<{ closed: number }[]>("SELECT p.closed FROM periods p JOIN grade_items i ON i.period_id = p.id WHERE i.id = $1", [itemId]);
  if (period[0]?.closed) throw new Error("Period is closed");
  const previous = await fetchGradeState(db, studentId, itemId);
  await db.execute("DELETE FROM grades WHERE student_id = $1 AND item_id = $2", [studentId, itemId]);
  await recordGradeHistory(db, studentId, itemId, previous, null, "delete");
}

export async function listGradeHistory(studentId: string, itemId: string): Promise<GradeHistoryEntry[]> {
  const db = await getDatabase();
  return db.select<GradeHistoryEntry[]>(
    `SELECT id, student_id AS studentId, item_id AS itemId,
       previous_value AS previousValue, previous_pending AS previousPending,
       new_value AS newValue, new_pending AS newPending,
       action, created_at AS createdAt, undone
     FROM grade_history
     WHERE student_id = $1 AND item_id = $2
     ORDER BY rowid DESC`,
    [studentId, itemId]
  );
}

export async function undoLastGrade(studentId: string, itemId: string): Promise<Grade | null> {
  const db = await getDatabase();
  await assertCourseEditable(db, "item", itemId);
  const period = await db.select<{ closed: number }[]>("SELECT p.closed FROM periods p JOIN grade_items i ON i.period_id = p.id WHERE i.id = $1", [itemId]);
  if (period[0]?.closed) throw new Error("Period is closed");
  const rows = await db.select<GradeHistoryEntry[]>(
    `SELECT id, student_id AS studentId, item_id AS itemId,
       previous_value AS previousValue, previous_pending AS previousPending,
       new_value AS newValue, new_pending AS newPending,
       action, created_at AS createdAt, undone
     FROM grade_history
     WHERE student_id = $1 AND item_id = $2 AND undone = 0
     ORDER BY rowid DESC LIMIT 1`,
    [studentId, itemId]
  );
  const entry = rows[0];
  if (!entry) return null;
  if (entry.previousValue === null || entry.previousPending === null) {
    await db.execute("DELETE FROM grades WHERE student_id = $1 AND item_id = $2", [studentId, itemId]);
  } else {
    await db.execute(
      `INSERT INTO grades (student_id, item_id, value, pending) VALUES ($1, $2, $3, $4)
       ON CONFLICT(student_id, item_id) DO UPDATE SET value = excluded.value, pending = excluded.pending`,
      [studentId, itemId, entry.previousValue, entry.previousPending]
    );
  }
  await db.execute("UPDATE grade_history SET undone = 1 WHERE id = $1", [entry.id]);
  if (entry.previousValue === null || entry.previousPending === null) return null;
  return { studentId, itemId, value: entry.previousValue, pending: entry.previousPending };
}

async function assertPeriodOpen(db: Database, periodId: string) {
  const period = await db.select<{ closed: number }[]>("SELECT closed FROM periods WHERE id = $1", [periodId]);
  if (period[0]?.closed) throw new Error("Period is closed");
}

export async function listGroups(periodId: string): Promise<Group[]> {
  const db = await getDatabase();
  return db.select<Group[]>(
    "SELECT id, period_id AS periodId, name, sort_order AS sortOrder FROM groups WHERE period_id = $1 ORDER BY sort_order, name COLLATE NOCASE",
    [periodId]
  );
}

export async function listGroupMemberships(periodId: string): Promise<GroupMembership[]> {
  const db = await getDatabase();
  return db.select<GroupMembership[]>(
    "SELECT group_id AS groupId, student_id AS studentId FROM group_members WHERE period_id = $1",
    [periodId]
  );
}

export async function createGroup(periodId: string, name: string): Promise<Group> {
  const db = await getDatabase();
  await assertCourseEditable(db, "period", periodId);
  await assertPeriodOpen(db, periodId);
  const id = crypto.randomUUID();
  const current = await db.select<{ sortOrder: number }[]>("SELECT COALESCE(MAX(sort_order), 0) AS sortOrder FROM groups WHERE period_id = $1", [periodId]);
  const sortOrder = (current[0]?.sortOrder ?? 0) + 1;
  await db.execute("INSERT INTO groups (id, period_id, name, sort_order) VALUES ($1, $2, $3, $4)", [id, periodId, name, sortOrder]);
  return { id, periodId, name, sortOrder };
}

export async function renameGroup(groupId: string, name: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "group", groupId);
  const group = await db.select<{ periodId: string }[]>("SELECT period_id AS periodId FROM groups WHERE id = $1", [groupId]);
  if (!group[0]) throw new Error("Group not found");
  await assertPeriodOpen(db, group[0].periodId);
  await db.execute("UPDATE groups SET name = $1 WHERE id = $2", [name, groupId]);
}

export async function deleteGroup(groupId: string) {
  const db = await getDatabase();
  await assertCourseEditable(db, "group", groupId);
  const group = await db.select<{ periodId: string }[]>("SELECT period_id AS periodId FROM groups WHERE id = $1", [groupId]);
  if (!group[0]) throw new Error("Group not found");
  await assertPeriodOpen(db, group[0].periodId);
  await db.execute("BEGIN");
  try {
    await db.execute("DELETE FROM group_members WHERE group_id = $1", [groupId]);
    await db.execute("DELETE FROM groups WHERE id = $1", [groupId]);
    await db.execute("COMMIT");
  } catch (error) {
    await db.execute("ROLLBACK");
    throw error;
  }
}

export async function assignStudentToGroup(periodId: string, studentId: string, groupId: string | null) {
  const db = await getDatabase();
  await assertCourseEditable(db, "period", periodId);
  await assertPeriodOpen(db, periodId);
  const period = await db.select<{ courseId: string }[]>("SELECT course_id AS courseId FROM periods WHERE id = $1", [periodId]);
  const student = await db.select<{ id: string }[]>("SELECT id FROM students WHERE id = $1 AND course_id = $2", [studentId, period[0]?.courseId]);
  if (!period[0] || !student[0]) throw new Error("Student does not belong to this period");
  if (groupId !== null) {
    const group = await db.select<{ id: string }[]>("SELECT id FROM groups WHERE id = $1 AND period_id = $2", [groupId, periodId]);
    if (!group[0]) throw new Error("Group does not belong to this period");
  }
  await db.execute("DELETE FROM group_members WHERE period_id = $1 AND student_id = $2", [periodId, studentId]);
  if (groupId !== null) {
    await db.execute("INSERT INTO group_members (period_id, group_id, student_id) VALUES ($1, $2, $3)", [periodId, groupId, studentId]);
  }
}

export async function copyGroupsFromPeriod(sourcePeriodId: string, destinationPeriodId: string): Promise<{ groups: Group[]; memberships: GroupMembership[] }> {
  if (sourcePeriodId === destinationPeriodId) throw new Error("Source and destination cutoffs must be different");
  const db = await getDatabase();
  await assertCourseEditable(db, "period", destinationPeriodId);
  const periods = await db.select<{ id: string; courseId: string }[]>(
    "SELECT id, course_id AS courseId FROM periods WHERE id IN ($1, $2)",
    [sourcePeriodId, destinationPeriodId]
  );
  const source = periods.find((p) => p.id === sourcePeriodId);
  const destination = periods.find((p) => p.id === destinationPeriodId);
  if (!source || !destination) throw new Error("Cutoff not found");
  if (source.courseId !== destination.courseId) throw new Error("Cutoffs belong to different courses");
  await assertPeriodOpen(db, destinationPeriodId);

  const sourceGroups = await db.select<Group[]>(
    "SELECT id, period_id AS periodId, name, sort_order AS sortOrder FROM groups WHERE period_id = $1 ORDER BY sort_order, name COLLATE NOCASE",
    [sourcePeriodId]
  );
  const sourceMemberships = await db.select<GroupMembership[]>(
    "SELECT group_id AS groupId, student_id AS studentId FROM group_members WHERE period_id = $1",
    [sourcePeriodId]
  );

  await db.execute("DELETE FROM group_members WHERE period_id = $1", [destinationPeriodId]);
  await db.execute("DELETE FROM groups WHERE period_id = $1", [destinationPeriodId]);

  const idMap = new Map<string, string>();
  const newGroups: Group[] = sourceGroups.map((group) => {
    const newId = crypto.randomUUID();
    idMap.set(group.id, newId);
    return { id: newId, periodId: destinationPeriodId, name: group.name, sortOrder: group.sortOrder };
  });

  if (newGroups.length) {
    const placeholders = newGroups.map((_, index) => `($${index * 4 + 1}, $${index * 4 + 2}, $${index * 4 + 3}, $${index * 4 + 4})`).join(", ");
    const params = newGroups.flatMap((group) => [group.id, group.periodId, group.name, group.sortOrder]);
    await db.execute(`INSERT INTO groups (id, period_id, name, sort_order) VALUES ${placeholders}`, params);
  }

  const candidateMemberships = sourceMemberships
    .map((membership) => ({ groupId: idMap.get(membership.groupId), studentId: membership.studentId }))
    .filter((membership): membership is { groupId: string; studentId: string } => !!membership.groupId);

  let newMemberships: GroupMembership[] = [];
  if (candidateMemberships.length) {
    const candidateStudentIds = [...new Set(candidateMemberships.map((m) => m.studentId))];
    const studentPlaceholders = candidateStudentIds.map((_, index) => `$${index + 2}`).join(", ");
    const validStudents = await db.select<{ id: string }[]>(
      `SELECT id FROM students WHERE course_id = $1 AND id IN (${studentPlaceholders})`,
      [destination.courseId, ...candidateStudentIds]
    );
    const validStudentIds = new Set(validStudents.map((s) => s.id));
    newMemberships = candidateMemberships.filter((m) => validStudentIds.has(m.studentId));

    if (newMemberships.length) {
      const memberPlaceholders = newMemberships.map((_, index) => `($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3})`).join(", ");
      const memberParams = newMemberships.flatMap((m) => [destinationPeriodId, m.groupId, m.studentId]);
      await db.execute(`INSERT INTO group_members (period_id, group_id, student_id) VALUES ${memberPlaceholders}`, memberParams);
    }
  }

  return { groups: newGroups, memberships: newMemberships };
}

export async function saveGroupGrade(groupId: string, itemId: string, value: number, pending: number): Promise<Grade[]> {
  const db = await getDatabase();
  await assertCourseEditable(db, "group", groupId);
  const group = await db.select<{ periodId: string; closed: number }[]>(
    "SELECT g.period_id AS periodId, p.closed AS closed FROM groups g JOIN periods p ON p.id = g.period_id WHERE g.id = $1",
    [groupId]
  );
  const item = await db.select<{ periodId: string; closed: number }[]>(
    "SELECT i.period_id AS periodId, p.closed AS closed FROM grade_items i JOIN periods p ON p.id = i.period_id WHERE i.id = $1",
    [itemId]
  );
  if (!group[0] || !item[0]) throw new Error("Group or grade item not found");
  if (group[0].periodId !== item[0].periodId) throw new Error("Group and grade item belong to different periods");
  if (group[0].closed) throw new Error("Period is closed");

  const members = await db.select<{ studentId: string }[]>(
    "SELECT student_id AS studentId FROM group_members WHERE group_id = $1 AND period_id = $2",
    [groupId, group[0].periodId]
  );
  if (!members.length) throw new Error("Group has no members");

  const placeholders = members.map((_, index) => `($${index * 3 + 1}, $${index * 3 + 2}, $${index * 3 + 3}, $${members.length * 3 + 1})`).join(", ");
  const params = members.flatMap((member) => [member.studentId, itemId, value]);
  params.push(pending);
  await db.execute(
    `INSERT INTO grades (student_id, item_id, value, pending) VALUES ${placeholders}
     ON CONFLICT(student_id, item_id) DO UPDATE SET value = excluded.value, pending = excluded.pending`,
    params
  );

  return members.map((member) => ({ studentId: member.studentId, itemId, value, pending }));
}

const ATTENDANCE_SESSION_COLUMNS = `s.id, s.course_id AS courseId, s.date, s.start_time AS startTime, s.hours, s.created_at AS createdAt,
  (SELECT COUNT(DISTINCT m.student_id) FROM attendance_marks m WHERE m.session_id = s.id AND m.state = 'absent') AS absentStudents,
  (SELECT COUNT(*) FROM attendance_marks m WHERE m.session_id = s.id AND m.state = 'absent') AS absentHours`;

async function fetchAttendanceSession(db: Database, sessionId: string): Promise<AttendanceSession | null> {
  const rows = await db.select<AttendanceSession[]>(`SELECT ${ATTENDANCE_SESSION_COLUMNS} FROM attendance_sessions s WHERE s.id = $1`, [sessionId]);
  return rows[0] ?? null;
}

// S1, S2, S7: validates everything first, then writes the session and one mark per current student per hour
// in a single statement. absentHoursByStudent lists 1-based absent hours; unlisted students are present.
export async function createAttendanceSession(courseId: string, timing: { date: string; startTime: string; hours: number }, absentHoursByStudent: Record<string, number[]>): Promise<AttendanceSession> {
  const db = await getDatabase();
  const course = await db.select<{ id: string }[]>("SELECT id FROM courses WHERE id = $1", [courseId]);
  if (!course[0]) throw new Error("Course not found");
  await assertCourseEditable(db, "course", courseId);
  if (!isValidSessionHours(timing.hours)) throw new Error("Class hours must be a whole number from 1 to 6");
  if (typeof timing.date !== "string" || !parseSessionDate(timing.date)) throw new Error(`Invalid attendance date: ${timing.date}`);
  if (typeof timing.startTime !== "string" || !isValidStartTime(timing.startTime)) throw new Error(`Invalid attendance start time: ${timing.startTime}`);
  const students = await db.select<{ id: string }[]>("SELECT id FROM students WHERE course_id = $1", [courseId]);
  const studentIds = new Set(students.map((student) => student.id));
  for (const [studentId, hours] of Object.entries(absentHoursByStudent)) {
    if (!studentIds.has(studentId)) throw new Error("Student does not belong to this course");
    const invalid = hours.find((hour) => !Number.isInteger(hour) || hour < 1 || hour > timing.hours);
    if (invalid !== undefined) throw new Error(`Absent hour out of range: ${invalid}`);
  }
  const marks = Object.fromEntries(students.map((student) => [student.id, Array.from({ length: timing.hours }, (_, index): AttendanceState => absentHoursByStudent[student.id]?.includes(index + 1) ? "absent" : "present")]));
  const id = crypto.randomUUID();
  await db.execute("INSERT INTO attendance_roll_calls (session_id, course_id, date, start_time, hours, marks) VALUES ($1, $2, $3, $4, $5, $6)", [id, courseId, timing.date, timing.startTime, timing.hours, JSON.stringify(marks)]);
  const session = await fetchAttendanceSession(db, id);
  if (!session) throw new Error("Attendance session was not saved");
  return session;
}

// S5: newest class first.
export async function listAttendanceSessions(courseId: string): Promise<AttendanceSession[]> {
  const db = await getDatabase();
  return db.select<AttendanceSession[]>(`SELECT ${ATTENDANCE_SESSION_COLUMNS} FROM attendance_sessions s WHERE s.course_id = $1 ORDER BY s.date DESC, s.start_time DESC, s.created_at DESC, s.rowid DESC`, [courseId]);
}

export async function listAttendanceMarks(sessionId: string): Promise<AttendanceMark[]> {
  const db = await getDatabase();
  return db.select<AttendanceMark[]>(`
    SELECT m.student_id AS studentId, m.hour, m.state FROM attendance_marks m JOIN students st ON st.id = m.student_id
    WHERE m.session_id = $1 ORDER BY st.sort_order, st.rowid, m.hour
  `, [sessionId]);
}

// S6: per student, absent hours over the hours recorded for them; justified hours are reported apart and not counted.
// Students without marks (added after every session) are not listed.
export async function courseAttendanceTotals(courseId: string): Promise<AttendanceTotal[]> {
  const db = await getDatabase();
  return db.select<AttendanceTotal[]>(`
    SELECT m.student_id AS studentId,
      SUM(m.state = 'absent') AS absentHours, SUM(m.state = 'justified') AS justifiedHours, COUNT(*) AS recordedHours
    FROM attendance_marks m JOIN attendance_sessions s ON s.id = m.session_id JOIN students st ON st.id = m.student_id
    WHERE s.course_id = $1 GROUP BY m.student_id ORDER BY MIN(st.sort_order), MIN(st.rowid)
  `, [courseId]);
}

// S3, S4, S5, S7, S8: validates, then appends one history entry whose trigger applies the new states in the same statement.
export async function correctAttendance(sessionId: string, studentId: string, correction: AttendanceCorrection): Promise<AttendanceState[]> {
  const db = await getDatabase();
  if (!(await fetchAttendanceSession(db, sessionId))) throw new Error("Attendance session not found");
  await assertCourseEditable(db, "session", sessionId);
  const marks = await db.select<{ state: string }[]>("SELECT state FROM attendance_marks WHERE session_id = $1 AND student_id = $2 ORDER BY hour", [sessionId, studentId]);
  if (!marks.length) throw new Error("Student has no attendance in this session");
  const before = marks.map((mark) => mark.state);
  if (!before.every(isAttendanceState)) throw new Error("Stored attendance has an unknown state");
  const after = applyCorrection(before, correction);
  const motive = correction.action === "excuse" ? correction.motive.trim() : null;
  await db.execute(
    "INSERT INTO attendance_history (id, session_id, student_id, action, motive, before_states, after_states) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [crypto.randomUUID(), sessionId, studentId, correction.action, motive, JSON.stringify(before), JSON.stringify(after)]
  );
  return after;
}

// S5: newest correction first.
export async function listAttendanceHistory(sessionId: string, studentId: string): Promise<AttendanceHistoryEntry[]> {
  const db = await getDatabase();
  const rows = await db.select<(Omit<AttendanceHistoryEntry, "beforeStates" | "afterStates"> & { beforeStates: string; afterStates: string })[]>(`
    SELECT id, session_id AS sessionId, student_id AS studentId, changed_at AS changedAt, action, motive,
      before_states AS beforeStates, after_states AS afterStates
    FROM attendance_history WHERE session_id = $1 AND student_id = $2 ORDER BY rowid DESC
  `, [sessionId, studentId]);
  return rows.map((row) => ({ ...row, beforeStates: JSON.parse(row.beforeStates), afterStates: JSON.parse(row.afterStates) }));
}

// Read-only snapshot of the rows the Campus upload needs (SELECTs only; never creates defaults).
export async function loadCampusRows() {
  const db = await getDatabase();
  const [courses, students, periods, items, grades] = await Promise.all([
    db.select<{ id: string; name: string }[]>("SELECT id, name FROM courses ORDER BY name"),
    db.select<{ id: string; courseId: string; fullName: string; code: string }[]>("SELECT id, course_id AS courseId, full_name AS fullName, code FROM students"),
    db.select<{ id: string; courseId: string; number: number; activityPercent: number; examPercent: number; closed: number }[]>("SELECT id, course_id AS courseId, number, activity_percent AS activityPercent, exam_percent AS examPercent, closed FROM periods"),
    db.select<{ id: string; periodId: string | null; isExam: number }[]>("SELECT id, period_id AS periodId, is_exam AS isExam FROM grade_items"),
    db.select<{ studentId: string; itemId: string; value: number; pending: number }[]>("SELECT student_id AS studentId, item_id AS itemId, value, pending FROM grades"),
  ]);
  return { courses, students, periods, items, grades };
}

// Courses with their students for "Sincronizar cursos" (SELECTs only).
export async function loadSyncCourses(): Promise<ExistingCourse[]> {
  const courses = await listCourses();
  const db = await getDatabase();
  return Promise.all(courses.map(async (course) => {
    const graded = await db.select<{ number: number }[]>("SELECT DISTINCT p.number FROM grades g JOIN grade_items i ON i.id = g.item_id JOIN periods p ON p.id = i.period_id WHERE p.course_id = $1", [course.id]);
    return { id: course.id, name: course.name, semester: course.semester, students: await listStudents(course.id), gradedPeriods: graded.map((row) => row.number) };
  }));
}

// Corte dates and module components of every synced Campus group that has them (SELECT only).
export type CampusGroupModuleInfo = { courseId: string; key: string; group: string; periods: CampusPeriodDates[]; components: CampusModuleComponent[] };

export async function listCampusModuleInfo(): Promise<CampusGroupModuleInfo[]> {
  const db = await getDatabase();
  const rows = await db.select<{ courseId: string; key: string; group: string; periodDates: string | null; moduleComponents: string | null }[]>(`
    SELECT m.course_id AS courseId, m.campus_key AS key, g.group_name AS "group", m.period_dates AS periodDates, m.module_components AS moduleComponents
    FROM campus_group_module_info m JOIN campus_course_groups g ON g.course_id = m.course_id AND g.campus_key = m.campus_key
    ORDER BY g.group_name, m.campus_key
  `);
  return rows.map(({ periodDates, moduleComponents, ...row }) => ({ ...row, ...decodeModuleInfo(periodDates, moduleComponents) }));
}

export type SyncResult = { courseName: string; created: boolean; added: number; failed: { code: string; reason: string }[]; imported: { period: number; grades: number }[]; importSkipped: { period: number; reason: string }[] };

// S4: stores a past Campus period as one "Nota del Campus" activity at 100% and closes the period.
// Re-checks that the period has no grades; its empty default activities are removed so they do not lower the average.
async function importCampusPeriod(courseId: string, periodNumber: number, grades: { code: string; value: number }[]) {
  const db = await getDatabase();
  const period = (await listPeriods(courseId)).find((p) => p.number === periodNumber);
  if (!period) throw new Error(`Period ${periodNumber} not found`);
  const existing = await db.select<{ n: number }[]>("SELECT COUNT(*) AS n FROM grades g JOIN grade_items i ON i.id = g.item_id WHERE i.period_id = $1", [period.id]);
  if (existing[0]?.n) throw new Error(`NOTAZOD ya tiene notas en el corte ${periodNumber}`);
  const students = await listStudents(courseId);
  await setPeriodClosed(period.id, false);
  await db.execute("DELETE FROM grade_history WHERE item_id IN (SELECT id FROM grade_items WHERE period_id = $1)", [period.id]);
  await db.execute("DELETE FROM grade_items WHERE period_id = $1", [period.id]);
  await updatePeriod({ ...period, closed: 0, activityPercent: 100, examPercent: 0 });
  const item = await createGradeItem(courseId, period.id, "Nota del Campus");
  let saved = 0;
  for (const grade of grades) {
    const student = students.find((s) => String(s.code).trim() === grade.code);
    if (!student) continue;
    await saveGrade({ studentId: student.id, itemId: item.id, value: grade.value, pending: 0 });
    saved++;
  }
  await setPeriodClosed(period.id, true);
  return saved;
}

// Applies a confirmed sync plan: creates courses and adds students; never deletes or edits.
// An internal backup is taken first. A failing student is reported and the rest continue.
export async function applyCourseSync(plan: SyncAction[]): Promise<SyncResult[]> {
  const db = await getDatabase();
  // S3, S5: the whole plan is refused before the backup or any write when a target semester is locked now, or
  // would be once the plan's own Campus dates are stored (it would lock mid-plan and drop the rest silently).
  const incomingBySemester = new Map<string, IncomingCampusDates[]>();
  for (const action of plan) {
    if (action.kind === "conflict") continue;
    const semester = action.kind === "create" ? action.semester : (await db.select<{ semester: string }[]>("SELECT semester FROM courses WHERE id = $1", [action.courseId]))[0]?.semester;
    if (semester === undefined) continue;
    const incoming = incomingBySemester.get(semester) ?? [];
    for (const group of action.campusGroups) {
      if (group.moduleInfo) incoming.push({ courseId: action.kind === "add" ? action.courseId : null, key: group.key, periodDates: encodeModuleInfo(group.moduleInfo).periodDates });
    }
    incomingBySemester.set(semester, incoming);
  }
  for (const [semester, incoming] of incomingBySemester) {
    if ((await semesterLocked(db, semester)) || (await semesterLocked(db, semester, incoming))) throw new Error(semesterLockedMessage(semester));
  }
  await createInternalBackup(db);
  const results: SyncResult[] = [];
  for (const action of plan) {
    if (action.kind === "conflict") continue;
    const courseId = action.kind === "create" ? (await createCourse(action.courseName, action.semester)).id : action.courseId;
    for (const group of action.campusGroups) {
      await db.execute(`INSERT INTO campus_course_groups (course_id, campus_key, program, group_name, schedule, room)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT(course_id, campus_key) DO UPDATE SET program = excluded.program, group_name = excluded.group_name, schedule = excluded.schedule, room = excluded.room`,
        [courseId, group.key, group.program, group.group, group.schedule, group.room]);
      // Module info read in this sync replaces the stored one (empty values included); a group whose form was not read keeps it.
      if (!group.moduleInfo) continue;
      const info = encodeModuleInfo(group.moduleInfo);
      await db.execute(`INSERT INTO campus_group_module_info (course_id, campus_key, period_dates, module_components) VALUES ($1, $2, $3, $4)
        ON CONFLICT(course_id, campus_key) DO UPDATE SET period_dates = excluded.period_dates, module_components = excluded.module_components`,
        [courseId, group.key, info.periodDates, info.moduleComponents]);
    }
    const result: SyncResult = { courseName: action.courseName, created: action.kind === "create", added: 0, failed: [], imported: [], importSkipped: [...action.periodSkips] };
    for (const student of action.toAdd) {
      try { await createStudent({ ...student, courseId }); result.added++; }
      catch (error) { result.failed.push({ code: student.code, reason: error instanceof Error ? error.message : String(error) }); }
    }
    for (const periodImport of action.periodImports) {
      try { result.imported.push({ period: periodImport.period, grades: await importCampusPeriod(courseId, periodImport.period, periodImport.grades) }); }
      catch (error) { result.importSkipped.push({ period: periodImport.period, reason: error instanceof Error ? error.message : String(error) }); }
    }
    results.push(result);
  }
  return results;
}
