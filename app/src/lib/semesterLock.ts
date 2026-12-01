// Semester lock rule (S2, S3): pure, no I/O, so it runs under `node --test`. Dates are "yyyy-mm-dd" local
// calendar days: the Campus corte 3 closing dates (campusModuleInfo.ts) and localIsoDate() (moduleInfo.ts) for today.
// A semester stays editable through its latest corte 3 end + SEMESTER_LOCK_GRACE_DAYS (inclusive) and is
// locked from the day after. End dates that are missing or not a real "yyyy-mm-dd" day are ignored; a
// semester with no valid corte 3 end is not locked. There is no reopen: the rule depends only on dates.

export const SEMESTER_LOCK_GRACE_DAYS = 7;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

// The calendar day as a UTC timestamp, or null when the text is not a real "yyyy-mm-dd" day.
function dayTime(value: string | null | undefined): number | null {
  const match = ISO_DAY.exec(value ?? "");
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day ? date.getTime() : null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function isSemesterLockedOn(corte3Ends: readonly (string | null | undefined)[], today: string): boolean {
  const ends = corte3Ends.map(dayTime).filter((time): time is number => time !== null);
  const now = dayTime(today);
  if (!ends.length || now === null) return false;
  return now > Math.max(...ends) + SEMESTER_LOCK_GRACE_DAYS * DAY_MS;
}

export function semesterLockedMessage(semester: string) {
  return `El semestre ${semester} está cerrado: no se puede modificar.`;
}
