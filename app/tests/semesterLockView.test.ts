// S4, S6: pure helpers of the read-only UI for locked semesters (which semesters to query, lock error → message).
import { test } from "node:test";
import assert from "node:assert/strict";
import { semesterLockedMessage } from "../src/lib/semesterLock.ts";
import { SEMESTER_CLOSED_LABEL, semesterLockError, semestersToCheck } from "../src/lib/semesterLockView.ts";

test("S6: the badge and the disabled-control reason read \"Semestre cerrado\"", () => {
  assert.equal(SEMESTER_CLOSED_LABEL, "Semestre cerrado");
});

test("S6: the semesters to query keep their order, without repeats or missing values", () => {
  assert.deepEqual(semestersToCheck(["2026-2", "2026-1", "2026-2"]), ["2026-2", "2026-1"]);
  assert.deepEqual(semestersToCheck(["2026-1", undefined, null, "", "2026-1"]), ["2026-1"]);
  assert.deepEqual(semestersToCheck([undefined, null]), []);
});

test("S4: a lock rejection from the data layer gives back its exact message", () => {
  const message = semesterLockedMessage("2026-1");
  assert.equal(semesterLockError(new Error(message)), "El semestre 2026-1 está cerrado: no se puede modificar.");
  assert.equal(semesterLockError(message), message);
});

test("S4: any other error is not a lock rejection", () => {
  assert.equal(semesterLockError(new Error("Period is closed")), null);
  assert.equal(semesterLockError(new Error(`Detalle: ${semesterLockedMessage("2026-1")}`)), null);
  assert.equal(semesterLockError(new Error("El semestre  está cerrado: no se puede modificar.")), null);
  assert.equal(semesterLockError(undefined), null);
  assert.equal(semesterLockError(null), null);
});

test("S4: any non-empty semester's exact lock message is a lock rejection; near misses are not", () => {
  for (const semester of ["2026-2", "2025-1", "X"]) {
    const message = semesterLockedMessage(semester);
    assert.equal(semesterLockError(new Error(message)), message);
    assert.equal(semesterLockError(new Error(`${message} `)), null, "trailing space");
    assert.equal(semesterLockError({ message }), null, "plain object, not an Error");
  }
});
