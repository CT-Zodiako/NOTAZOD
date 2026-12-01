// Options of the semester switcher (S1): every distinct course semester plus the current one,
// newest first. Semesters follow the "YYYY-N" convention of currentSemester().
export function semesterOptions(courseSemesters: string[], current: string) {
  return [...new Set([current, ...courseSemesters])].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}
