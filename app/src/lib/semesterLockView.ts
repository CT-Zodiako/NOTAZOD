// Read-only UI for locked semesters (S4, S6): pure helpers, no I/O, so they run under `node --test`.
import { semesterLockedMessage } from "./semesterLock.ts";

// Badge text and the reason shown on every editing control a locked semester disables.
export const SEMESTER_CLOSED_LABEL = "Semestre cerrado";

// The semesters whose lock the UI reads (shown semester, open course's semester, ...), in order, once each.
export function semestersToCheck(semesters: readonly (string | null | undefined)[]): string[] {
  return [...new Set(semesters.filter((semester): semester is string => !!semester))];
}

// The data layer's lock message when the error is a lock rejection (S5), otherwise null.
const [LOCK_PREFIX, LOCK_SUFFIX] = semesterLockedMessage("\u0000").split("\u0000");

export function semesterLockError(cause: unknown): string | null {
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  const semester = message.startsWith(LOCK_PREFIX) && message.endsWith(LOCK_SUFFIX) ? message.slice(LOCK_PREFIX.length, message.length - LOCK_SUFFIX.length) : "";
  return semester.trim() ? message : null;
}
