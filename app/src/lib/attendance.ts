import { dayLabel, formatTime, parseSchedule } from "./schedule.ts";

// Attendance (odd/tasks/attendance.md): pure rules for roll calls, corrections and totals.
// A session has 1-6 class hours; each student has one state per hour and every absent hour is one absence.
export const ATTENDANCE_STATES = ["present", "absent", "justified"] as const;
export type AttendanceState = (typeof ATTENDANCE_STATES)[number];
export const ATTENDANCE_ACTIONS = ["late", "excuse", "present", "edit"] as const;
export type AttendanceAction = (typeof ATTENDANCE_ACTIONS)[number];
export type AttendanceCorrection =
  | { action: "late"; arrivalHour: number }
  | { action: "excuse"; motive: string }
  | { action: "present" }
  | { action: "edit"; states: AttendanceState[] };

export const MIN_SESSION_HOURS = 1;
export const MAX_SESSION_HOURS = 6;
export const DEFAULT_SESSION_HOURS = 2;

const MONTH_LABELS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"] as const;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isAttendanceState(value: unknown): value is AttendanceState {
  return typeof value === "string" && (ATTENDANCE_STATES as readonly string[]).includes(value);
}

export function isValidSessionHours(hours: unknown): hours is number {
  return Number.isInteger(hours) && (hours as number) >= MIN_SESSION_HOURS && (hours as number) <= MAX_SESSION_HOURS;
}

// "YYYY-MM-DD" as a local calendar date; null when it is not a real date.
export function parseSessionDate(date: string): Date | null {
  const match = DATE.exec(date);
  if (!match) return null;
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return parsed.getFullYear() === Number(match[1]) && parsed.getMonth() === Number(match[2]) - 1 && parsed.getDate() === Number(match[3]) ? parsed : null;
}

export function isValidStartTime(time: string): boolean {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  return !!match && Number(match[1]) <= 23 && Number(match[2]) <= 59;
}

// S2: the longest Campus segment on the date's weekday gives the start and the hours (rounded, 1-6);
// with no matching segment the default is 2 hours and the caller picks the start.
export function defaultSessionTiming(schedules: string[], date: string): { startTime: string | null; hours: number } {
  const day = parseSessionDate(date)?.getDay();
  const segments = schedules.flatMap(parseSchedule).filter((segment) => segment.day === day);
  if (!segments.length) return { startTime: null, hours: DEFAULT_SESSION_HOURS };
  const longest = segments.reduce((best, segment) => segment.end - segment.start > best.end - best.start ? segment : best);
  const hours = Math.min(MAX_SESSION_HOURS, Math.max(MIN_SESSION_HOURS, Math.round((longest.end - longest.start) / 60)));
  return { startTime: formatTime(longest.start), hours };
}

// Initial roll-call fields: today's date and its Campus timing, else the current whole hour.
export function rollCallDefaults(schedules: string[], now: Date): { date: string; startTime: string; hours: number } {
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const timing = defaultSessionTiming(schedules, date);
  return { date, startTime: timing.startTime ?? formatTime(now.getHours() * 60), hours: timing.hours };
}

// S3: arriving at hour N leaves the hours before N absent and N onwards present.
export function lateArrivalStates(hours: number, arrivalHour: number): AttendanceState[] {
  if (!Number.isInteger(arrivalHour) || arrivalHour < 1 || arrivalHour > hours) throw new Error(`Arrival hour out of range: ${arrivalHour}`);
  return Array.from({ length: hours }, (_, index) => index + 1 < arrivalHour ? "absent" : "present");
}

// S9a: leaving at hour N (2..hours) leaves the hours before N present and N onwards absent; leaving at hour 1 is "No vino".
export function leftEarlyStates(hours: number, leftHour: number): AttendanceState[] {
  if (!Number.isInteger(leftHour) || leftHour < 2 || leftHour > hours) throw new Error(`Leaving hour out of range: ${leftHour}`);
  return Array.from({ length: hours }, (_, index) => index + 1 < leftHour ? "present" : "absent");
}

// S8: an edit sets every hour present or absent; an already justified hour may stay justified.
function editedStates(states: AttendanceState[], edited: unknown): AttendanceState[] {
  if (!Array.isArray(edited) || edited.length !== states.length) throw new Error("An edit needs one state per hour");
  edited.forEach((state, index) => {
    if (state !== "present" && state !== "absent" && !(state === "justified" && states[index] === "justified")) throw new Error(`Invalid attendance state for hour ${index + 1}: ${state}`);
  });
  return [...edited];
}

// S3, S4, S8: the states after a correction. Rejects an empty motive, an invalid edit, an unknown action and a correction that changes nothing.
export function applyCorrection(states: AttendanceState[], correction: AttendanceCorrection): AttendanceState[] {
  let next: AttendanceState[];
  switch (correction.action) {
    case "late":
      next = lateArrivalStates(states.length, correction.arrivalHour);
      break;
    case "excuse":
      if (typeof correction.motive !== "string" || !correction.motive.trim()) throw new Error("An excuse needs a motive");
      next = states.map((state) => state === "absent" ? "justified" : state);
      break;
    case "present":
      next = states.map(() => "present");
      break;
    case "edit":
      next = editedStates(states, correction.states);
      break;
    default:
      throw new Error(`Unknown attendance correction: ${(correction as { action: unknown }).action}`);
  }
  if (next.every((state, index) => state === states[index])) throw new Error("The correction does not change any hour");
  return next;
}

// Tapping an hour in the correction dialog (S8): absent <-> present, a justified hour becomes present.
export function toggleCorrectionHour(states: AttendanceState[], index: number): AttendanceState[] {
  return states.map((state, position) => position === index ? (state === "present" ? "absent" : "present") : state);
}

// "15:00" and hour index 1 -> "16:00–17:00"; empty when the start time is not HH:MM.
export function hourRangeLabel(startTime: string, index: number): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(startTime.trim());
  if (!match) return "";
  const start = Number(match[1]) * 60 + Number(match[2]) + index * 60;
  return `${formatTime(start)}–${formatTime(start + 60)}`;
}

export function toggleHour(states: AttendanceState[], index: number): AttendanceState[] {
  return states.map((state, position) => position === index ? (state === "absent" ? "present" : "absent") : state);
}

export function resizeStates(states: AttendanceState[], hours: number): AttendanceState[] {
  return Array.from({ length: hours }, (_, index) => states[index] ?? "present");
}

export function stateCounts(states: AttendanceState[]): Record<AttendanceState, number> {
  const counts = { present: 0, absent: 0, justified: 0 };
  for (const state of states) counts[state] += 1;
  return counts;
}

const plural = (count: number, singular: string, many: string) => `${count} ${count === 1 ? singular : many}`;

export function rollCallSummary(rows: AttendanceState[][]): string {
  const withAbsences = rows.filter((states) => states.includes("absent")).length;
  const absences = rows.reduce((total, states) => total + stateCounts(states).absent, 0);
  return `${rows.length - withAbsences} presentes · ${withAbsences} con faltas · ${plural(absences, "falta", "faltas")} en total`;
}

export function sessionLabel(absentStudents: number): string {
  return absentStudents ? plural(absentStudents, "ausente", "ausentes") : "Completo";
}

export function courseTotalLabel(absentHours: number, recordedHours: number): string {
  return `${absentHours} / ${recordedHours} h`;
}

export function formatSessionDate(date: string): string {
  const parsed = parseSessionDate(date);
  return parsed ? `${dayLabel(parsed.getDay())} ${parsed.getDate()} ${MONTH_LABELS[parsed.getMonth()]}` : date;
}

// S9 (design/tomar-asistencia/03): one student at a time with a live list. A roll call keeps one entry per student,
// null while the student has not been called yet; a student not called counts and is saved as present (S1).
export type RollCallMarks = (AttendanceState[] | null)[];
export type RollCallChoice = { kind: "present" } | { kind: "absent" } | { kind: "late"; arrivalHour: number } | { kind: "left"; leftHour: number };

// Vino, No vino, Llegó tarde a la hora N and Se fue a la hora N.
export function choiceStates(choice: RollCallChoice, hours: number): AttendanceState[] {
  if (choice.kind === "late") return lateArrivalStates(hours, choice.arrivalHour);
  if (choice.kind === "left") return leftEarlyStates(hours, choice.leftHour);
  return resizeStates([], hours).map(() => choice.kind);
}

// The first student not called yet; marks.length when everyone was called.
export function nextToCall(marks: RollCallMarks): number {
  const index = marks.findIndex((states) => !states);
  return index < 0 ? marks.length : index;
}

export function rollCallRows(marks: RollCallMarks, hours: number): AttendanceState[][] {
  return marks.map((states) => states ?? resizeStates([], hours));
}

export function rollCallPendingLabel(marks: RollCallMarks): string {
  const left = marks.filter((states) => !states).length;
  const offline = "Se guarda en este equipo, sin internet.";
  if (!left) return `Todos pasados. ${offline}`;
  return `${plural(left, "estudiante sin pasar", "estudiantes sin pasar")}: si guardás ahora ${left === 1 ? "queda presente" : "quedan presentes"}. ${offline}`;
}

// "15:00" and hour index 2 -> "17:00".
export function hourStartLabel(startTime: string, index: number): string {
  return hourRangeLabel(startTime, index).split("–")[0];
}

// "Jue 26 nov · 15:00–18:00 · 3 horas"
export function rollCallTimingLabel(date: string, startTime: string, hours: number): string {
  return `${formatSessionDate(date)} · ${hourStartLabel(startTime, 0)}–${hourStartLabel(startTime, hours)} · ${plural(hours, "hora", "horas")}`;
}

// A student's row in the live list: not called, came, did not come, arrived late, left early or another mix.
export function describeRollCallMark(states: AttendanceState[] | null, startTime: string): { tone: "pending" | "present" | "absent" | "partial"; mark: string; text: string } {
  if (!states) return { tone: "pending", mark: "—", text: "sin pasar" };
  const absences = stateCounts(states).absent;
  const faltas = plural(absences, "falta", "faltas");
  if (!absences) return { tone: "present", mark: "✓", text: "vino" };
  if (absences === states.length) return { tone: "absent", mark: `${absences}F`, text: `no vino (${faltas})` };
  const firstPresent = states.indexOf("present");
  if (states.every((state, index) => (index < firstPresent) === (state === "absent"))) {
    const time = hourStartLabel(startTime, firstPresent);
    return { tone: "partial", mark: `Llegó ${time}`, text: `llegó a las ${time} (${faltas})` };
  }
  const firstAbsent = states.indexOf("absent");
  if (states.every((state, index) => (index < firstAbsent) === (state === "present"))) {
    const time = hourStartLabel(startTime, firstAbsent);
    return { tone: "partial", mark: `Se fue ${time}`, text: `se fue a las ${time} (${faltas})` };
  }
  return { tone: "absent", mark: `${absences}F`, text: faltas };
}

// Letter and number shortcuts only: Enter and Space keep running the focused button, nothing fires while typing,
// with a modifier, or from a held-down key (it would mark the following students too).
export function rollCallKeyAction(event: { key: string; targetTag: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; repeat?: boolean }, hours: number): RollCallChoice | { kind: "back" } | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return null;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(event.targetTag)) return null;
  const key = event.key.toLowerCase();
  if (key === "v") return { kind: "present" };
  if (key === "n") return { kind: "absent" };
  if (key === "arrowleft") return { kind: "back" };
  const hour = /^[2-6]$/.test(key) ? Number(key) : 0;
  return hour && hour <= hours ? { kind: "late", arrivalHour: hour } : null;
}

const STATE_MARKS: Record<AttendanceState, string> = { present: "✓", absent: "F", justified: "J" };

export function describeHistoryEntry(entry: { action: AttendanceAction; motive: string | null; beforeStates: AttendanceState[]; afterStates: AttendanceState[] }): string {
  const before = `(antes ${plural(stateCounts(entry.beforeStates).absent, "falta", "faltas")})`;
  if (entry.action === "edit") return `Corregida: ${entry.afterStates.map((state) => STATE_MARKS[state]).join(" ")} ${before}`;
  if (entry.action === "late") return `Llegó tarde: presente desde la hora ${entry.afterStates.indexOf("present") + 1} ${before}`;
  if (entry.action === "excuse") return `Justificada: ${entry.motive ?? ""} ${before}`;
  return `Sí vino: presente en todas las horas ${before}`;
}
