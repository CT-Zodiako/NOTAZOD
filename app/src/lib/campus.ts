import { invoke } from "@tauri-apps/api/core";
import { buildCampusData, checkUploaded, formatGrade, matchGroup, planUpload, scopeToCourse, verifyGroup, type UploadCheck, type Verification } from "./campusGrades";
import { classifyGradingForm, MISSING_FORM_REASON, pastGradesOf, uploadFormFailure, type CampusCourseGroup, type GradingFormState } from "./campusSync";
import { moduleInfoFromPage, type CampusFormInfoRaw, type CampusModuleInfo } from "./campusModuleInfo";
import { loadCampusRows } from "./db";
import type { StudentDraft } from "./validation";

// Drives the Campus inside NOTAZOD's own "campus" window (see campus_open / campus_eval in lib.rs).
// Scripts sent to the window are synchronous DOM reads and writes; the Campus page cannot call the app.

const BASE = "https://campus2.unimayor.edu.co/CampusRegistroNotas/";
const LIST_URL = `${BASE}Formularios/wfListarGruposCalif.aspx`;
const LOGIN_TIMEOUT = 15 * 60 * 1000;
const PAGE_TIMEOUT = 60 * 1000;
const AUTO_KEY = "notazodCampusAuto";
const LOG_KEY = "notazodCampusDialogs";

export type CampusRow = { code: string; name: string; inputName: string; campus: string; notazod: string; confirmed?: boolean };
export type CampusGroup = Verification & {
  key: string;
  index: number;
  inScope: boolean;
  course?: string;
  openColumn: number | null;
  notazodPeriodClosed?: boolean | null;
  rows: CampusRow[];
  saved?: boolean;
  dialogs?: CampusDialog[];
};
export type CampusReport = { mode: "dry-run" | "save"; canSave: boolean; groups: CampusGroup[]; stoppedWith?: string };
type CampusDialog = { type: string; message: string; answer: boolean };
type ListedGroup = { index: number; program: string; group: string; module: string; total: number };
type FormRow = { code: string; name: string; inputs: ({ name: string; value: string; editable: boolean } | null)[] };
type Form = { rows: FormRow[]; openColumn: number | null; state: GradingFormState; hasSave: boolean };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function evalInCampus<T>(body: string): Promise<T> {
  const script = `(function(){try{return JSON.stringify({ok:true,value:(function(){${body}})()})}catch(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)})}})()`;
  const raw = await invoke<string>("campus_eval", { script });
  let parsed: unknown = JSON.parse(raw);
  if (typeof parsed === "string") parsed = JSON.parse(parsed);
  const result = parsed as { ok: boolean; value?: T; error?: string };
  if (!result.ok) throw new Error(`Campus page error: ${result.error}`);
  return result.value as T;
}

// Polls until the script returns a truthy value; errors while a page is loading count as "not yet".
async function waitFor<T>(body: string, timeout: number, what: string): Promise<T> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try {
      const value = await evalInCampus<T>(body);
      if (value) return value;
    } catch { /* page still loading */ }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${what}.`);
}

// Runs a script that starts a navigation, then waits for the new document to finish loading.
async function navigate(trigger: string, ready: string, what: string) {
  await evalInCampus(`window.__notazodOldPage = 1; ${trigger}; return true;`);
  await waitFor(`return document.readyState === "complete" && !window.__notazodOldPage && (function(){ ${ready} })();`, PAGE_TIMEOUT, what);
}

// Opens (or focuses) the NOTAZOD Campus window so the teacher can browse the Campus directly.
export async function openCampusWindow() {
  await invoke("campus_open");
}

async function ensureLoggedIn(onStatus: (message: string) => void) {
  await invoke("campus_open");
  const end = Date.now() + LOGIN_TIMEOUT;
  while (Date.now() < end) {
    let state: { href: string; ready: boolean } | null = null;
    try { state = await evalInCampus<{ href: string; ready: boolean }>(`return { href: location.href, ready: document.readyState === "complete" };`); } catch { /* window still opening */ }
    if (state?.ready) {
      if (state.href.startsWith(LIST_URL)) return;
      if (/\/Sesion\//i.test(state.href)) onStatus("Iniciá sesión en la ventana del Campus (usuario, contraseña y código).");
      else { await navigate(`location.href = ${JSON.stringify(LIST_URL)}`, "return true", "the Campus group list"); continue; }
    }
    await sleep(1000);
  }
  throw new Error("Timed out waiting for the Campus login.");
}

const LIST_GROUPS = `
  const table = [...document.querySelectorAll("table")].find((t) => t.querySelector("a[href*='__doPostBack']"));
  if (!table) return [];
  return [...table.rows].slice(1).map((row, index) => {
    const cells = [...row.cells].map((cell) => cell.textContent.trim().replace(/\\s+/g, " "));
    return { index, program: cells[2], group: cells[3], module: cells[4], total: Number(cells[5]) };
  });`;

// Raw grading form; classifyGradingForm (campusSync.ts) decides open, closed, ambiguous or missing.
const READ_FORM = `
  const hasSave = !!document.getElementById("ContentPlaceHolder1_btnGuardarNotas");
  const table = document.getElementById("ContentPlaceHolder1_gvEstudiantes");
  if (!table) return { found: false, hasSave, rows: [] };
  const header = [...table.rows[0].cells].map((cell) => cell.textContent.trim());
  const codeIndex = header.indexOf("Código");
  const nameIndex = header.indexOf("Alumno");
  const rows = [...table.rows].slice(1).filter((row) => row.cells.length > codeIndex).map((row) => ({
    code: row.cells[codeIndex].textContent.trim(),
    name: row.cells[nameIndex].textContent.trim().replace(/\\s+/g, " "),
    inputs: [1, 2, 3].map((n) => { const input = row.querySelector("input[name$='nota_examen_" + n + "']"); return input && { name: input.name, value: input.value, editable: !input.readOnly && !input.disabled }; }),
  }));
  return { found: true, hasSave, rows };`;

async function readForm(): Promise<Form> {
  const raw = await evalInCampus<{ found: boolean; hasSave: boolean; rows: FormRow[] }>(READ_FORM);
  return { rows: raw.rows, hasSave: raw.hasSave, ...classifyGradingForm(raw) };
}

const groupKey = (group: ListedGroup) => `${group.program} | ${group.group} | ${group.module}`;

async function openList() {
  await navigate(`location.href = ${JSON.stringify(LIST_URL)}`, `return location.href.startsWith(${JSON.stringify(LIST_URL)});`, "the Campus group list");
}

// forSave waits for the student table and the save button, as an upload needs. Otherwise it only
// waits for the grading page to finish loading (navigate checks the new document is complete); the
// form is rendered by the server, so a closed platform without the table or button does not time out.
async function openGroup(key: string, forSave: boolean) {
  await openList();
  const groups = await evalInCampus<ListedGroup[]>(LIST_GROUPS);
  const target = groups.find((group) => groupKey(group) === key);
  if (!target) throw new Error(`Campus group disappeared from the list: ${key}`);
  await navigate(
    `const table = [...document.querySelectorAll("table")].find((t) => t.querySelector("a[href*='__doPostBack']"));
     [...table.querySelectorAll("a")].filter((a) => a.textContent.trim() === "Calificar")[${target.index}].click()`,
    forSave
      ? `return !!document.getElementById("ContentPlaceHolder1_gvEstudiantes") && !!document.getElementById("ContentPlaceHolder1_btnGuardarNotas");`
      : `return !!document.body;`,
    `the grading form of ${key}`,
  );
}

// S2-S5: verifies every Campus group by student code and, with save, stores the open period column
// of the selected course's groups only when all of them verified, then reads each one back.
export async function runCampusUpload(courseId: string, save: boolean, onStatus: (message: string) => void): Promise<CampusReport> {
  const data = buildCampusData(await loadCampusRows());
  onStatus("Abriendo el Campus...");
  await ensureLoggedIn(onStatus);

  const report: CampusReport = { mode: save ? "save" : "dry-run", canSave: false, groups: [] };
  await openList();
  const listed = await evalInCampus<ListedGroup[]>(LIST_GROUPS);
  for (const [position, group] of listed.entries()) {
    onStatus(`Revisando grupo ${position + 1} de ${listed.length} en el Campus...`);
    const key = groupKey(group);
    await openGroup(key, false);
    const form = await readForm();
    const verification = verifyGroup({ name: key, codes: form.rows.map((row) => row.code), openColumn: form.openColumn }, data.courses);
    const entry: CampusGroup = { key, index: group.index, inScope: false, openColumn: form.openColumn, ...verification, rows: [] };
    // A form without the table or the save button cannot be saved, so it fails here, before any group
    // of the course is saved. Without the table the group cannot be matched; it may belong to any
    // course, so it blocks saving for all of them.
    const formFailure = uploadFormFailure(form);
    if (formFailure && (form.state === "missing" || entry.status === "verified")) { entry.status = "failed"; entry.reason = formFailure; }
    if (form.state === "missing") entry.candidateIds = data.courses.map((course) => course.id);
    if (verification.status !== "unmatched" && form.rows.length !== group.total) {
      entry.status = "failed";
      entry.reason = `read ${form.rows.length} students but the Campus list says ${group.total}`;
    }
    if (entry.status === "verified" && form.openColumn) {
      const course = data.courses.find((c) => c.id === verification.courseId)!;
      const period = data.periodInfo(course.id, form.openColumn);
      entry.course = course.name;
      entry.notazodPeriodClosed = period ? Boolean(period.closed) : null;
      for (const row of form.rows) {
        const grade = data.gradeFor(course.id, form.openColumn, row.code);
        const input = row.inputs[form.openColumn - 1];
        if (grade === null || !input) { entry.status = "failed"; entry.reason = `NOTAZOD has no period ${form.openColumn} grade for ${row.code}`; entry.rows = []; break; }
        entry.rows.push({ code: row.code, name: row.name, inputName: input.name, campus: input.value, notazod: formatGrade(grade) });
      }
    }
    report.groups.push(entry);
  }

  const inScope = scopeToCourse(report.groups, courseId);
  for (const group of report.groups) group.inScope = inScope.includes(group);
  report.canSave = planUpload(inScope).canSave;
  if (!save || !report.canSave) return report;

  try {
    for (const group of inScope.filter((entry) => entry.status === "verified")) {
      onStatus(`Guardando ${group.key}...`);
      await openGroup(group.key, true);
      const form = await readForm();
      const column = group.openColumn! - 1;
      const sameStudents = form.openColumn === group.openColumn && form.rows.length === group.rows.length && form.rows.every((row, i) => row.code === group.rows[i].code && row.inputs[column]?.name === group.rows[i].inputName);
      if (!sameStudents) throw new Error(`Campus form changed since verification for ${group.key}; stopped before saving it.`);
      const values = Object.fromEntries(group.rows.map((row) => [row.inputName, row.notazod]));
      await evalInCampus(`
        const values = ${JSON.stringify(values)};
        for (const [name, value] of Object.entries(values)) {
          const input = document.getElementsByName(name)[0];
          if (!input) throw new Error("missing input " + name);
          input.value = value;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        }
        return true;`);
      const typed = await readForm();
      if (!group.rows.every((row, i) => typed.rows[i].inputs[column]?.value === row.notazod)) throw new Error(`Typed values did not stick for ${group.key}; stopped before saving it.`);

      // The Campus confirms with "¿Esta seguro?"; the injected script accepts only that and logs it.
      const dialogs = await evalInCampus<CampusDialog[]>(`
        sessionStorage.setItem(${JSON.stringify(AUTO_KEY)}, "1");
        sessionStorage.removeItem(${JSON.stringify(LOG_KEY)});
        window.__notazodOldPage = 1;
        document.getElementById("ContentPlaceHolder1_btnGuardarNotas").click();
        return JSON.parse(sessionStorage.getItem(${JSON.stringify(LOG_KEY)}) || "[]");`);
      const refused = dialogs.find((dialog) => dialog.type === "confirm" && !dialog.answer);
      if (refused) throw new Error(`Unexpected Campus dialog "${refused.message}" for ${group.key}; it was dismissed and nothing more was saved.`);
      await waitFor(`return document.readyState === "complete" && !window.__notazodOldPage;`, PAGE_TIMEOUT, `the Campus to save ${group.key}`);
      group.dialogs = [...dialogs, ...await evalInCampus<CampusDialog[]>(`return JSON.parse(sessionStorage.getItem(${JSON.stringify(LOG_KEY)}) || "[]");`)];

      await openGroup(group.key, true);
      const stored = await readForm();
      for (const [i, row] of group.rows.entries()) row.confirmed = stored.rows[i]?.code === row.code && stored.rows[i].inputs[column]?.value === row.notazod;
      group.saved = group.rows.every((row) => row.confirmed);
      if (!group.saved) throw new Error(`The Campus did not keep the grades of ${group.key}; stopped before the next group.`);
    }
  } catch (error) {
    report.stoppedWith = error instanceof Error ? error.message : String(error);
  } finally {
    try { await evalInCampus(`sessionStorage.removeItem(${JSON.stringify(AUTO_KEY)}); return true;`); } catch { /* window closed */ }
  }
  return report;
}

// ---- "Verificar Campus": read-only check that every NOTAZOD period grade is in the Campus ----

export type CheckRow = { code: string; name: string; period: number; campus: string; notazod: string; state: UploadCheck };
export type CheckGroup = Verification & { key: string; course?: string; periods: number[]; rows: CheckRow[] };

// Reads every Campus grading form and compares each period column that has grades in NOTAZOD.
// Nothing is typed or saved in the Campus.
export async function runCampusCheck(onStatus: (message: string) => void): Promise<CheckGroup[]> {
  const data = buildCampusData(await loadCampusRows());
  onStatus("Abriendo el Campus...");
  await ensureLoggedIn(onStatus);
  await openList();
  const listed = await evalInCampus<ListedGroup[]>(LIST_GROUPS);
  const groups: CheckGroup[] = [];
  for (const [position, group] of listed.entries()) {
    onStatus(`Revisando grupo ${position + 1} de ${listed.length} en el Campus...`);
    const key = groupKey(group);
    await openGroup(key, false);
    const form = await readForm();
    const entry: CheckGroup = { key, ...matchGroup({ name: key, codes: form.rows.map((row) => row.code) }, data.courses), periods: [], rows: [] };
    if (form.state === "missing") { entry.status = "failed"; entry.reason = MISSING_FORM_REASON; }
    if (entry.status !== "unmatched" && form.rows.length !== group.total) {
      entry.status = "failed";
      entry.reason = `read ${form.rows.length} students but the Campus list says ${group.total}`;
    }
    if (entry.status === "verified") {
      const course = data.courses.find((c) => c.id === entry.courseId)!;
      entry.course = course.name;
      entry.periods = [1, 2, 3].filter((period) => data.periodHasGrades(course.id, period));
      for (const period of entry.periods) {
        for (const row of form.rows) {
          const grade = data.gradeFor(course.id, period, row.code) ?? 0;
          const campus = row.inputs[period - 1]?.value ?? "";
          entry.rows.push({ code: row.code, name: row.name, period, campus, notazod: formatGrade(grade), state: checkUploaded(campus, grade) });
        }
      }
    }
    groups.push(entry);
  }
  return groups;
}

// ---- "Sincronizar cursos": read every group of "Información estudiantes" ----

const INFO_URL = `${BASE}Formularios/wfListarGruposInfoA.aspx`;
const NORMALIZE = `const norm = (text) => String(text || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/\\s+/g, " ").trim().toLowerCase();`;

// The group list: columns are looked up by header so the reader does not depend on their order.
const LIST_INFO_GROUPS = `${NORMALIZE}
  const table = [...document.querySelectorAll("table")].find((t) => t.rows.length > 1 && /consultar/.test(norm(t.rows[0].textContent)) && /grupo/.test(norm(t.rows[0].textContent)));
  if (!table) return null;
  const header = [...table.rows[0].cells].map((cell) => norm(cell.textContent));
  const at = (name) => header.findIndex((h) => h.startsWith(name));
  const [program, group, module, consult, schedule, room] = [at("programa"), at("grupo"), at("comp"), at("consultar"), at("horario"), at("salon")];
  if ([program, group, module, consult, schedule, room].some((i) => i < 0)) throw new Error("Missing Campus group table columns: " + header.join(", "));
  return [...table.rows].slice(1).map((row, index) => {
    const text = (i) => (i >= 0 && row.cells[i] ? row.cells[i].textContent.replace(/\\s+/g, " ").trim() : "");
    const control = row.cells[consult] && row.cells[consult].querySelector("a, input[type=image], input[type=submit], button");
    return { index, program: text(program), group: text(group), module: text(module), schedule: text(schedule), room: text(room), hasControl: !!control };
  });`;

const READ_INFO_STUDENTS = `${NORMALIZE}
  const table = [...document.querySelectorAll("table")].find((t) => t.rows.length && /codigo/.test(norm(t.rows[0].textContent)) && /correo 1/.test(norm(t.rows[0].textContent)));
  if (!table) return null;
  const header = [...table.rows[0].cells].map((cell) => norm(cell.textContent));
  const at = (name) => header.indexOf(name);
  const columns = { fullName: at("nombre"), code: at("codigo"), documentId: at("documento"), institutionalEmail: at("correo 1"), personalEmail: at("correo 2") };
  if (Object.values(columns).some((i) => i < 0)) throw new Error("Unexpected student table columns: " + header.join(", "));
  return [...table.rows].slice(1).filter((row) => row.cells.length >= header.length).map((row) =>
    Object.fromEntries(Object.entries(columns).map(([key, i]) => [key, row.cells[i].textContent.replace(/\\s+/g, " ").trim()])));`;

// S2: raw text for the "Apertura/Cierre Corte N" boxes and the cells of any table with a "Habilitable"
// header cell (the module components); campusModuleInfo.ts parses them.
const READ_MODULE_INFO = `${NORMALIZE}
  const text = document.body ? (document.body.innerText || document.body.textContent || "") : "";
  const tables = [...document.querySelectorAll("table")]
    .filter((t) => [...t.rows].some((row) => [...row.cells].some((cell) => norm(cell.textContent).startsWith("habilitable"))))
    .map((t) => [...t.rows].map((row) => [...row.cells].map((cell) => cell.textContent.replace(/\\s+/g, " ").trim())));
  return { text, tables };`;

type InfoGroup = { index: number; program: string; group: string; module: string; schedule: string; room: string; hasControl: boolean };

// Reads every Campus group with its students (name, code, document and both emails).
// expectedCount comes from the grading list when the same group appears there.
export async function readCampusCourses(onStatus: (message: string) => void): Promise<CampusCourseGroup[]> {
  onStatus("Abriendo el Campus...");
  await ensureLoggedIn(onStatus);
  await openList();
  const graded = await evalInCampus<ListedGroup[]>(LIST_GROUPS);
  const totals = new Map(graded.map((g) => [`${g.group} | ${g.module}`, g.total]));

  // S4: the grading form tells which period is open and holds the values of the periods before it
  // (all three once the platform is closed). A form without the table imports nothing; the sync goes on.
  const periodsByGroup = new Map<string, { openColumn: number | null; formState: GradingFormState; pastGrades: { period: number; values: Record<string, string> }[]; moduleInfo?: CampusModuleInfo }>();
  for (const [position, group] of graded.entries()) {
    onStatus(`Leyendo notas del grupo ${position + 1} de ${graded.length}...`);
    await openGroup(groupKey(group), false);
    const form = await readForm();
    const pastGrades = pastGradesOf(form);
    // S2: corte dates and module components; a page that cannot be read (error or null) leaves them out,
    // so the stored values are kept, and the sync goes on.
    let moduleInfo: CampusModuleInfo | undefined;
    try { moduleInfo = moduleInfoFromPage(await evalInCampus<CampusFormInfoRaw | null>(READ_MODULE_INFO)); } catch { moduleInfo = undefined; }
    periodsByGroup.set(`${group.group} | ${group.module}`, { openColumn: form.openColumn, formState: form.state, pastGrades, moduleInfo });
  }

  const openInfo = () => navigate(`location.href = ${JSON.stringify(INFO_URL)}`, `return location.href.startsWith(${JSON.stringify(INFO_URL)});`, "the Información estudiantes list");
  await openInfo();
  const groups = await evalInCampus<InfoGroup[] | null>(LIST_INFO_GROUPS);
  if (!groups) throw new Error("Could not find the group list in Información estudiantes.");

  const result: CampusCourseGroup[] = [];
  for (const [position, group] of groups.entries()) {
    onStatus(`Leyendo grupo ${position + 1} de ${groups.length} del Campus...`);
    if (!group.hasControl) throw new Error(`No "Consultar estudiantes" button for ${group.group}.`);
    if (position > 0) await openInfo();
    await navigate(
      `${NORMALIZE}
       const table = [...document.querySelectorAll("table")].find((t) => t.rows.length > 1 && /consultar/.test(norm(t.rows[0].textContent)) && /grupo/.test(norm(t.rows[0].textContent)));
       const consult = [...table.rows[0].cells].findIndex((cell) => norm(cell.textContent).startsWith("consultar"));
       table.rows[${group.index + 1}].cells[consult].querySelector("a, input[type=image], input[type=submit], button").click()`,
      `${NORMALIZE} return [...document.querySelectorAll("table")].some((t) => t.rows.length && /correo 1/.test(norm(t.rows[0].textContent)));`,
      `the students of ${group.group}`,
    );
    const students = await evalInCampus<StudentDraft[] | null>(READ_INFO_STUDENTS);
    if (!students) throw new Error(`Could not read the students of ${group.group}.`);
    result.push({
      key: `${group.program} | ${group.group} | ${group.module}`,
      program: group.program,
      group: group.group,
      module: group.module,
      schedule: group.schedule,
      room: group.room,
      students,
      expectedCount: totals.get(`${group.group} | ${group.module}`) ?? null,
      openColumn: periodsByGroup.get(`${group.group} | ${group.module}`)?.openColumn ?? null,
      formState: periodsByGroup.get(`${group.group} | ${group.module}`)?.formState,
      pastGrades: periodsByGroup.get(`${group.group} | ${group.module}`)?.pastGrades ?? [],
      moduleInfo: periodsByGroup.get(`${group.group} | ${group.module}`)?.moduleInfo,
    });
  }
  return result;
}
