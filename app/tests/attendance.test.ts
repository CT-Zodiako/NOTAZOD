import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyCorrection,
  courseTotalLabel,
  defaultSessionTiming,
  describeHistoryEntry,
  formatSessionDate,
  lateArrivalStates,
  resizeStates,
  rollCallDefaults,
  rollCallSummary,
  sessionLabel,
  stateCounts,
  toggleHour,
} from "../src/lib/attendance.ts";

// 2026-11-05 is a jueves, 2026-11-06 a viernes, 2026-11-08 a domingo.
test("default timing (S2): the weekday's Campus segment gives the start and the hours", () => {
  assert.deepEqual(defaultSessionTiming(["JUE 15:00-18:00; VIE 14:00-17:00"], "2026-11-05"), { startTime: "15:00", hours: 3 });
  assert.deepEqual(defaultSessionTiming(["JUE 15:00-18:00; VIE 14:00-17:00"], "2026-11-06"), { startTime: "14:00", hours: 3 });
  assert.deepEqual(defaultSessionTiming(["LUN 16:00-18:00"], "2026-11-02"), { startTime: "16:00", hours: 2 });
});

test("default timing (S2): when several groups or segments match the weekday, the longest wins", () => {
  assert.deepEqual(defaultSessionTiming(["JUE 07:00-09:00", "JUE 13:00-17:00; JUE 18:00-19:00"], "2026-11-05"), { startTime: "13:00", hours: 4 });
  assert.deepEqual(defaultSessionTiming(["JUE 18:00-19:00; JUE 08:00-11:00"], "2026-11-05"), { startTime: "08:00", hours: 3 });
});

test("default timing (S2): no schedule, no class that weekday or an invalid date default to 2 hours and no start", () => {
  assert.deepEqual(defaultSessionTiming([], "2026-11-05"), { startTime: null, hours: 2 });
  assert.deepEqual(defaultSessionTiming(["LUN 16:00-18:00"], "2026-11-08"), { startTime: null, hours: 2 });
  assert.deepEqual(defaultSessionTiming(["sin horario"], "2026-11-05"), { startTime: null, hours: 2 });
  assert.deepEqual(defaultSessionTiming(["JUE 15:00-18:00"], "no es fecha"), { startTime: null, hours: 2 });
});

test("default timing (S2): partial hours round to whole class hours within 1-6", () => {
  assert.deepEqual(defaultSessionTiming(["MAR 13:00-17:30"], "2026-11-03"), { startTime: "13:00", hours: 5 });
  assert.deepEqual(defaultSessionTiming(["MAR 13:00-13:20"], "2026-11-03"), { startTime: "13:00", hours: 1 });
  assert.deepEqual(defaultSessionTiming(["MAR 06:00-20:00"], "2026-11-03"), { startTime: "06:00", hours: 6 });
});

test("roll call defaults (S2): today's date, the Campus timing, else the current hour and 2 hours", () => {
  assert.deepEqual(rollCallDefaults(["JUE 15:00-18:00"], new Date(2026, 10, 5, 15, 20)), { date: "2026-11-05", startTime: "15:00", hours: 3 });
  assert.deepEqual(rollCallDefaults(["JUE 15:00-18:00"], new Date(2026, 10, 6, 9, 41)), { date: "2026-11-06", startTime: "09:00", hours: 2 });
  assert.deepEqual(rollCallDefaults([], new Date(2026, 0, 2, 7, 5)), { date: "2026-01-02", startTime: "07:00", hours: 2 });
});

test("late arrival (S3): hours before the arrival hour are absent, the rest present", () => {
  assert.deepEqual(lateArrivalStates(3, 2), ["absent", "present", "present"]);
  assert.deepEqual(lateArrivalStates(3, 3), ["absent", "absent", "present"]);
  assert.deepEqual(lateArrivalStates(3, 1), ["present", "present", "present"]);
  assert.deepEqual(lateArrivalStates(1, 1), ["present"]);
});

for (const [hours, arrival] of [[3, 0], [3, 4], [3, 1.5], [3, Number.NaN]] as const) {
  test(`late arrival (S7): arrival hour ${arrival} of ${hours} is rejected`, () => {
    assert.throws(() => lateArrivalStates(hours, arrival), { message: `Arrival hour out of range: ${arrival}` });
  });
}

test("corrections (S3, S4): late, excuse and present produce the new per-hour states", () => {
  assert.deepEqual(applyCorrection(["absent", "absent", "absent"], { action: "late", arrivalHour: 2 }), ["absent", "present", "present"]);
  assert.deepEqual(applyCorrection(["absent", "present", "absent"], { action: "excuse", motive: "Incapacidad médica" }), ["justified", "present", "justified"]);
  assert.deepEqual(applyCorrection(["justified", "absent"], { action: "excuse", motive: "Permiso" }), ["justified", "justified"]);
  assert.deepEqual(applyCorrection(["absent", "justified", "present"], { action: "present" }), ["present", "present", "present"]);
  assert.deepEqual(applyCorrection(["justified", "justified"], { action: "late", arrivalHour: 2 }), ["absent", "present"]);
});

test("corrections (S7): an excuse needs a motive, unknown actions and no-op corrections are rejected", () => {
  assert.throws(() => applyCorrection(["absent"], { action: "excuse", motive: "   " }), { message: "An excuse needs a motive" });
  assert.throws(() => applyCorrection(["absent"], { action: "excuse", motive: "" }), { message: "An excuse needs a motive" });
  assert.throws(() => applyCorrection(["absent"], { action: "borrar" } as never), { message: "Unknown attendance correction: borrar" });
  assert.throws(() => applyCorrection(["present", "present"], { action: "present" }), { message: "The correction does not change any hour" });
  assert.throws(() => applyCorrection(["present", "justified"], { action: "excuse", motive: "Permiso" }), { message: "The correction does not change any hour" });
  assert.throws(() => applyCorrection(["absent", "present"], { action: "late", arrivalHour: 2 }), { message: "The correction does not change any hour" });
  assert.throws(() => applyCorrection(["absent", "absent"], { action: "late", arrivalHour: 3 }), { message: "Arrival hour out of range: 3" });
});

test("roll call (S1, S9): tapping an hour toggles only that hour", () => {
  assert.deepEqual(toggleHour(["present", "present", "present"], 1), ["present", "absent", "present"]);
  assert.deepEqual(toggleHour(["absent", "present"], 0), ["present", "present"]);
});

test("roll call (S2): changing the hours keeps the marked hours and adds present ones", () => {
  assert.deepEqual(resizeStates(["absent", "present"], 4), ["absent", "present", "present", "present"]);
  assert.deepEqual(resizeStates(["absent", "present", "absent"], 2), ["absent", "present"]);
});

test("roll call summary (S1): presentes, con faltas and faltas en total", () => {
  assert.equal(rollCallSummary([["present", "present"], ["absent", "absent"], ["absent", "present"]]), "1 presentes · 2 con faltas · 3 faltas en total");
  assert.equal(rollCallSummary([["present"], ["absent"]]), "1 presentes · 1 con faltas · 1 falta en total");
  assert.equal(rollCallSummary([["present"], ["present"]]), "2 presentes · 0 con faltas · 0 faltas en total");
  assert.equal(rollCallSummary([]), "0 presentes · 0 con faltas · 0 faltas en total");
});

test("totals (S2, S4): absent hours count, justified hours do not", () => {
  assert.deepEqual(stateCounts(["absent", "justified", "present", "absent"]), { present: 1, absent: 2, justified: 1 });
  assert.deepEqual(stateCounts([]), { present: 0, absent: 0, justified: 0 });
});

test("labels (S6): session pill, absences of a class and course total", () => {
  assert.equal(sessionLabel(0), "Completo");
  assert.equal(sessionLabel(1), "1 ausente");
  assert.equal(sessionLabel(4), "4 ausentes");
  assert.equal(courseTotalLabel(5, 12), "5 / 12 h");
  assert.equal(formatSessionDate("2026-10-29"), "Jue 29 oct");
  assert.equal(formatSessionDate("2026-11-06"), "Vie 6 nov");
});

test("history (S5): each correction is described with the absences it replaced", () => {
  assert.equal(describeHistoryEntry({ action: "late", motive: null, beforeStates: ["absent", "absent", "absent"], afterStates: ["absent", "present", "present"] }), "Llegó tarde: presente desde la hora 2 (antes 3 faltas)");
  assert.equal(describeHistoryEntry({ action: "excuse", motive: "Incapacidad médica", beforeStates: ["absent", "absent", "absent"], afterStates: ["justified", "justified", "justified"] }), "Justificada: Incapacidad médica (antes 3 faltas)");
  assert.equal(describeHistoryEntry({ action: "present", motive: null, beforeStates: ["absent", "present"], afterStates: ["present", "present"] }), "Sí vino: presente en todas las horas (antes 1 falta)");
});

// Design 04 / S8: the correction dialog edits the hours directly and saves them as one "edit" correction.
import { hourRangeLabel, toggleCorrectionHour } from "../src/lib/attendance.ts";

test("edit (S8): any present/absent combination of the session's hours is stored as given", () => {
  assert.deepEqual(applyCorrection(["present", "present", "present"], { action: "edit", states: ["present", "present", "absent"] }), ["present", "present", "absent"]);
  assert.deepEqual(applyCorrection(["present", "absent", "present"], { action: "edit", states: ["absent", "absent", "absent"] }), ["absent", "absent", "absent"]);
  assert.deepEqual(applyCorrection(["absent", "absent", "absent"], { action: "edit", states: ["absent", "present", "present"] }), ["absent", "present", "present"]);
  assert.deepEqual(applyCorrection(["justified", "absent"], { action: "edit", states: ["absent", "present"] }), ["absent", "present"]);
});

test("edit (S8): a justified hour left untouched stays justified while other hours change", () => {
  assert.deepEqual(applyCorrection(["justified", "absent", "absent"], { action: "edit", states: ["justified", "present", "absent"] }), ["justified", "present", "absent"]);
});

for (const [label, before, states, message] of [
  ["a no-op", ["absent", "present"], ["absent", "present"], "The correction does not change any hour"],
  ["too few hours", ["absent", "present"], ["present"], "An edit needs one state per hour"],
  ["too many hours", ["absent", "present"], ["present", "present", "present"], "An edit needs one state per hour"],
  ["no states", ["absent", "present"], undefined, "An edit needs one state per hour"],
  ["an unknown state", ["absent", "present"], ["present", "late"], "Invalid attendance state for hour 2: late"],
  ["a new justified hour", ["absent", "present"], ["justified", "present"], "Invalid attendance state for hour 1: justified"],
] as const) {
  test(`edit (S8): ${label} is rejected`, () => {
    assert.throws(() => applyCorrection([...before], { action: "edit", states: states as never }), { message });
  });
}

test("history (S8): an edit shows the new hours and the absences it replaced", () => {
  assert.equal(describeHistoryEntry({ action: "edit", motive: null, beforeStates: ["absent", "absent", "absent"], afterStates: ["absent", "present", "present"] }), "Corregida: F ✓ ✓ (antes 3 faltas)");
  assert.equal(describeHistoryEntry({ action: "edit", motive: null, beforeStates: ["present", "present", "present"], afterStates: ["present", "present", "absent"] }), "Corregida: ✓ ✓ F (antes 0 faltas)");
  assert.equal(describeHistoryEntry({ action: "edit", motive: null, beforeStates: ["justified", "present"], afterStates: ["justified", "absent"] }), "Corregida: J F (antes 0 faltas)");
});

test("correction: tapping an hour toggles absent and present; a justified hour becomes present", () => {
  assert.deepEqual(toggleCorrectionHour(["absent", "present", "justified"], 0), ["present", "present", "justified"]);
  assert.deepEqual(toggleCorrectionHour(["absent", "present", "justified"], 1), ["absent", "absent", "justified"]);
  assert.deepEqual(toggleCorrectionHour(["absent", "present", "justified"], 2), ["absent", "present", "present"]);
});

test("correction: each hour shows its real time range from the session start", () => {
  assert.equal(hourRangeLabel("15:00", 0), "15:00–16:00");
  assert.equal(hourRangeLabel("15:00", 2), "17:00–18:00");
  assert.equal(hourRangeLabel("7:30", 1), "08:30–09:30");
  assert.equal(hourRangeLabel("bad", 0), "");
});

// Design tomar-asistencia/03 / S9: one student at a time, a live list instead of the review step, Guardar always enabled.
import {
  choiceStates,
  describeRollCallMark,
  hourStartLabel,
  nextToCall,
  rollCallKeyAction,
  rollCallPendingLabel,
  rollCallRows,
  rollCallTimingLabel,
} from "../src/lib/attendance.ts";

test("roll call (S9): Vino, No vino and Llegó tarde at hour N give the per-hour states", () => {
  assert.deepEqual(choiceStates({ kind: "present" }, 3), ["present", "present", "present"]);
  assert.deepEqual(choiceStates({ kind: "absent" }, 3), ["absent", "absent", "absent"]);
  assert.deepEqual(choiceStates({ kind: "late", arrivalHour: 2 }, 3), ["absent", "present", "present"]);
  assert.deepEqual(choiceStates({ kind: "late", arrivalHour: 3 }, 3), ["absent", "absent", "present"]);
  assert.deepEqual(choiceStates({ kind: "absent" }, 1), ["absent"]);
});

test("roll call (S7): a late arrival outside the session's hours is rejected", () => {
  assert.throws(() => choiceStates({ kind: "late", arrivalHour: 4 }, 3), { message: "Arrival hour out of range: 4" });
});

test("roll call (S9): the next student is the first one not yet called, or the end when everyone was called", () => {
  assert.equal(nextToCall([null, null, null]), 0);
  assert.equal(nextToCall([["present"], null, null]), 1);
  // Changing a student further up the list returns to the first one not yet called.
  assert.equal(nextToCall([["present"], ["absent"], null, ["present"], null]), 2);
  assert.equal(nextToCall([["present"], ["absent"]]), 2);
  assert.equal(nextToCall([]), 0);
});

test("roll call (S1, S9): anyone not yet called counts and is saved as present", () => {
  assert.deepEqual(rollCallRows([null, ["absent", "present"]], 2), [["present", "present"], ["absent", "present"]]);
  assert.equal(rollCallSummary(rollCallRows([null, ["absent", "absent"], ["absent", "present"], null], 2)), "2 presentes · 2 con faltas · 3 faltas en total");
});

test("roll call (S9): the save bar says how many are not called yet and that they stay present", () => {
  assert.equal(rollCallPendingLabel([null, ["present"], null]), "2 estudiantes sin pasar: si guardás ahora quedan presentes. Se guarda en este equipo, sin internet.");
  assert.equal(rollCallPendingLabel([null, ["absent"]]), "1 estudiante sin pasar: si guardás ahora queda presente. Se guarda en este equipo, sin internet.");
  assert.equal(rollCallPendingLabel([["present"], ["absent"]]), "Todos pasados. Se guarda en este equipo, sin internet.");
});

test("roll call (S9): the live list shows not called, present, absent, late and left early with real times", () => {
  assert.deepEqual(describeRollCallMark(null, "15:00"), { tone: "pending", mark: "—", text: "sin pasar" });
  assert.deepEqual(describeRollCallMark(["present", "present", "present"], "15:00"), { tone: "present", mark: "✓", text: "vino" });
  assert.deepEqual(describeRollCallMark(["absent", "absent", "absent"], "15:00"), { tone: "absent", mark: "3F", text: "no vino (3 faltas)" });
  assert.deepEqual(describeRollCallMark(["absent"], "15:00"), { tone: "absent", mark: "1F", text: "no vino (1 falta)" });
  assert.deepEqual(describeRollCallMark(["absent", "present", "present"], "15:00"), { tone: "partial", mark: "Llegó 16:00", text: "llegó a las 16:00 (1 falta)" });
  assert.deepEqual(describeRollCallMark(["absent", "absent", "present"], "15:00"), { tone: "partial", mark: "Llegó 17:00", text: "llegó a las 17:00 (2 faltas)" });
  assert.deepEqual(describeRollCallMark(["present", "present", "absent"], "15:00"), { tone: "partial", mark: "Se fue 17:00", text: "se fue a las 17:00 (1 falta)" });
  assert.deepEqual(describeRollCallMark(["present", "absent", "present"], "15:00"), { tone: "absent", mark: "1F", text: "1 falta" });
});

test("roll call (S9): each hour starts at its real time from the session start", () => {
  assert.equal(hourStartLabel("15:00", 0), "15:00");
  assert.equal(hourStartLabel("15:00", 2), "17:00");
  assert.equal(hourStartLabel("07:30", 1), "08:30");
});

test("roll call (S2, S9): the session line shows the date, the time range and the hours", () => {
  assert.equal(rollCallTimingLabel("2026-11-26", "15:00", 3), "Jue 26 nov · 15:00–18:00 · 3 horas");
  assert.equal(rollCallTimingLabel("2026-11-27", "07:00", 1), "Vie 27 nov · 07:00–08:00 · 1 hora");
});

const key = (value: string, extra: Partial<Parameters<typeof rollCallKeyAction>[0]> = {}) => rollCallKeyAction({ key: value, targetTag: "DIV", ...extra }, 3);

test("roll call keys (S9): V is Vino, N is No vino, 2..hours is Llegó tarde at that hour, ← goes back", () => {
  assert.deepEqual(key("v"), { kind: "present" });
  assert.deepEqual(key("V"), { kind: "present" });
  assert.deepEqual(key("n"), { kind: "absent" });
  assert.deepEqual(key("2"), { kind: "late", arrivalHour: 2 });
  assert.deepEqual(key("3"), { kind: "late", arrivalHour: 3 });
  assert.deepEqual(key("ArrowLeft"), { kind: "back" });
  assert.deepEqual(key("v", { targetTag: "BUTTON" }), { kind: "present" });
});

test("roll call keys (S9): hours outside the session, 1, other keys and modifiers do nothing", () => {
  assert.equal(key("4"), null);
  assert.equal(key("1"), null);
  assert.equal(key("a"), null);
  assert.equal(rollCallKeyAction({ key: "2", targetTag: "DIV" }, 1), null);
  assert.equal(key("v", { ctrlKey: true }), null);
  assert.equal(key("n", { metaKey: true }), null);
  assert.equal(key("2", { altKey: true }), null);
  // Holding a key down must not mark the following students too.
  assert.equal(key("n", { repeat: true }), null);
});

test("roll call keys (S9): Enter and Space run the focused button, never a shortcut", () => {
  assert.equal(key("Enter", { targetTag: "BUTTON" }), null);
  assert.equal(key(" ", { targetTag: "BUTTON" }), null);
  assert.equal(key("Enter"), null);
  assert.equal(key("Enter", { shiftKey: true }), null);
});

test("roll call keys (S9): no shortcut while typing in an input", () => {
  for (const targetTag of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(key("v", { targetTag }), null);
    assert.equal(key("2", { targetTag }), null);
    assert.equal(key("ArrowLeft", { targetTag }), null);
  }
});

// S9a: "Se fue a las HH:MM" — present before that hour, absent from it onwards, in one click.
import { leftEarlyStates } from "../src/lib/attendance.ts";

test("roll call (S9a): Se fue a la hora N leaves the hours before N present and N onwards absent", () => {
  assert.deepEqual(leftEarlyStates(3, 2), ["present", "absent", "absent"]);
  assert.deepEqual(leftEarlyStates(3, 3), ["present", "present", "absent"]);
  assert.deepEqual(leftEarlyStates(2, 2), ["present", "absent"]);
  assert.deepEqual(choiceStates({ kind: "left", leftHour: 2 }, 3), ["present", "absent", "absent"]);
  assert.deepEqual(choiceStates({ kind: "left", leftHour: 6 }, 6), ["present", "present", "present", "present", "present", "absent"]);
});

for (const [hours, leftHour] of [[3, 1], [3, 0], [3, 4], [1, 1], [3, 2.5], [3, Number.NaN]] as const) {
  test(`roll call (S7, S9a): leaving at hour ${leftHour} of ${hours} is rejected`, () => {
    assert.throws(() => leftEarlyStates(hours, leftHour), { message: `Leaving hour out of range: ${leftHour}` });
    assert.throws(() => choiceStates({ kind: "left", leftHour }, hours), { message: `Leaving hour out of range: ${leftHour}` });
  });
}

test("roll call (S9a): the live list shows Se fue HH:MM with the faltas for these marks", () => {
  assert.deepEqual(describeRollCallMark(choiceStates({ kind: "left", leftHour: 2 }, 3), "15:00"), { tone: "partial", mark: "Se fue 16:00", text: "se fue a las 16:00 (2 faltas)" });
  assert.deepEqual(describeRollCallMark(choiceStates({ kind: "left", leftHour: 3 }, 3), "15:00"), { tone: "partial", mark: "Se fue 17:00", text: "se fue a las 17:00 (1 falta)" });
});

test("roll call keys (S9a): digits stay Llegó tarde; Se fue has no shortcut", () => {
  assert.deepEqual(rollCallKeyAction({ key: "2", targetTag: "DIV" }, 3), { kind: "late", arrivalHour: 2 });
  assert.equal(rollCallKeyAction({ key: "s", targetTag: "DIV" }, 3), null);
});
