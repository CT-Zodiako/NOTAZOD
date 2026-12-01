// S1: options of the semester switcher (home + sidebar).
import { test } from "node:test";
import assert from "node:assert/strict";
import { semesterOptions } from "../src/lib/semesters.ts";

test("lists every distinct course semester plus the current one, newest first", () => {
  assert.deepEqual(semesterOptions(["2025-2", "2026-1", "2025-2", "2026-1"], "2026-2"), ["2026-2", "2026-1", "2025-2"]);
});

test("the current semester appears once when courses already use it", () => {
  assert.deepEqual(semesterOptions(["2026-2", "2026-1", "2026-2"], "2026-2"), ["2026-2", "2026-1"]);
});

test("with no courses the only option is the current semester", () => {
  assert.deepEqual(semesterOptions([], "2026-2"), ["2026-2"]);
});

test("orders by year before term and keeps a past current semester in place", () => {
  assert.deepEqual(semesterOptions(["2027-1", "2024-2", "2025-1"], "2025-2"), ["2027-1", "2025-2", "2025-1", "2024-2"]);
});
