// S2, S3: the pure semester lock rule. Dates are "yyyy-mm-dd" local calendar days, as the Campus corte 3 closing dates are stored.
// The semester stays editable through the latest corte 3 end + 7 days (inclusive) and locks from end + 8 days.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSemesterLockedOn, SEMESTER_LOCK_GRACE_DAYS, semesterLockedMessage } from "../src/lib/semesterLock.ts";

test("S2: the grace period after the corte 3 end is 7 days", () => {
  assert.equal(SEMESTER_LOCK_GRACE_DAYS, 7);
});

test("S2: the semester is open on the corte 3 end date and through the grace period", () => {
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2026-12-14"), false);
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2026-12-15"), false);
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2026-12-16"), false);
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2026-12-22"), false, "end + 7 is still open");
});

test("S2: the semester locks on end + 8 days", () => {
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2026-12-23"), true);
  assert.equal(isSemesterLockedOn(["2026-12-15"], "2027-03-01"), true);
});

test("S2: the grace period crosses month, year and leap-day boundaries by calendar days", () => {
  assert.equal(isSemesterLockedOn(["2026-12-28"], "2027-01-04"), false);
  assert.equal(isSemesterLockedOn(["2026-12-28"], "2027-01-05"), true);
  assert.equal(isSemesterLockedOn(["2028-02-25"], "2028-03-03"), false);
  assert.equal(isSemesterLockedOn(["2028-02-25"], "2028-03-04"), true);
});

test("S2: the latest corte 3 end among the semester's courses decides", () => {
  const ends = ["2026-12-01", "2026-12-15", "2026-11-20"];
  assert.equal(isSemesterLockedOn(ends, "2026-12-09"), false, "past the earlier courses' grace, inside the latest one");
  assert.equal(isSemesterLockedOn(ends, "2026-12-22"), false);
  assert.equal(isSemesterLockedOn(ends, "2026-12-23"), true);
});

test("S2: a semester without a corte 3 end date is not locked", () => {
  assert.equal(isSemesterLockedOn([], "2030-01-01"), false);
  assert.equal(isSemesterLockedOn([null, undefined, ""], "2030-01-01"), false);
});

test("S2: malformed end dates are ignored; only valid dates count", () => {
  assert.equal(isSemesterLockedOn(["15/12/2026", "2026-13-01", "2026-02-30", "2026-12-1", "garbage"], "2030-01-01"), false);
  // A malformed value that sorts after the real date does not hide the lock.
  assert.equal(isSemesterLockedOn(["2026-12-15", "2026-99-99", "x"], "2026-12-23"), true);
});

test("S5: the lock message names the semester", () => {
  assert.equal(semesterLockedMessage("2026-2"), "El semestre 2026-2 está cerrado: no se puede modificar.");
});
