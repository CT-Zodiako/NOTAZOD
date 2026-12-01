# Semester switcher and semester lock

Lets the teacher pick which semester to view (home and sidebar) and makes a finished semester fully read-only.
A semester locks automatically once the corte 3 end date of its courses has passed; the lock is permanent.

## Specs

- S1 Semester switcher. User: "quieor poder cambiar de semestre y ya osea ver 2026 1 o 2026 2". One selector, placed in "Inicio y barra lateral": changing it changes both the home course list/agenda and the sidebar course list. It lists every semester that has courses (plus the current one), newest first, and defaults to `currentSemester()` (`app/src/lib/campusSync.ts:40`).
- S2 Automatic lock trigger. User: "con la fecha del corte3 cierra" (answer to "¿Qué dispara el cierre definitivo del semestre?"; closing mode chosen: "Automático"). Grace period, user: "podemos hacer una seman despeu osea 7 dias". A semester is locked when today's local date is more than 7 days after the latest corte 3 closing date among that semester's courses: editable through end + 7 days inclusive, locked from end + 8 days. The corte 3 date is the real Campus one the home screen shows: `closes` of the `period: 3` entry in `campus_group_module_info.period_dates` (see `app/src/lib/campusModuleInfo.ts`), across every synced group of the semester's courses. `periods.end` is NOT used (it is an internal default, first open + 90 days, never set by the user). A semester with no Campus corte 3 closing date is not locked. Lock unit confirmed by the user: "semestre completo" — the semester, not each course, is the lock unit, and the latest corte 3 end among its courses decides.
- S3 Lock is permanent. User: "despeus de que se acab el semstre ya no no se modifcia nada" (answer to "¿Se puede reabrir un semestre cerrado?"). No reopen action exists in the UI or the data layer.
- S4 Lock scope: "Todo (solo lectura total)" = "Notas, actividades, asistencia, estudiantes, grupos, Campus y borrar curso". In a locked semester no grade, activity, period (dates, percentages, open/close), attendance (roll call, corrections), student, group, course (rename, color, delete) or Campus action (sync into it, upload grades, verify) may change data. The original request also says "ya no poder subir ni modificar".
- S5 Enforced in the data layer, not only hidden in the UI: every mutating function in `app/src/lib/db.ts` that touches a course in a locked semester rejects with the error message `El semestre {semester} está cerrado: no se puede modificar.` and leaves stored data unchanged. Campus sync must not create or update courses in a semester that is already locked (stored dates). A sync into a semester that is still open imports everything first (courses, groups, students, corte imports) and stores the plan's Campus corte dates last, so a sync bringing a corte 3 date past its grace imports all of it and then leaves the semester locked (user choice, Log L9). The result never depends on the order of the plan's actions.
- S6 Read-only UI: viewing a locked semester shows a visible "Semestre cerrado" badge (home, sidebar header and course view); editing controls are disabled or hidden, grades still display, and read-only exports (PNG/CSV) keep working.

## Tasks

- T1 S1 — semester switcher state in `App.tsx` (home + sidebar). route: worker. commit: 159e075. Done.
- T2 S2, S3, S5 — pure lock rule in a new lib module + data-layer guards in `db.ts` with tests. route: worker. Risk: item 3 (shared write paths). commits: 9827cc8, a29c4c7, 3992c56, f54cee3, 9859090 (review correction). Done: native reviews approved; independent verifier S2/S3/S5 met.
- T3 S4, S6 — read-only UI for locked semesters in `App.tsx`. route: worker, after T1 and T2. commits: e5b2163, 4f0f26d (verifier gap: Campus upload handler, daily lock re-read in course view). Done: native review approved; verifier S6 met, S4 gap closed in 4f0f26d. Pending: manual check in staging (L7).

Slice boundary: the branch holds ~1080 authored lines in 8 commits (over the ~400-line slice); T1 | T2 | T3 are separable review slices if the delivery needs chained PRs.

## Log

- L1 (original request): "quiero guardar las notas de pasados la idea estener data de eso que se podria analisar despues como podemos hacerlo"
- L2 (scope answer): "quieor poder cambiar de semestre y ya osea ver 2026 1 o 2026 2 y cuando se termina cerrar ya no poder subir ni modificar" / "solo quiero guardar no quiero nada de anlizas" / export identity: "Siempre con datos" (export not in scope).
- L3: blocks "Notas y actividades"; reopen: "despeus de que se acab el semstre ya no no se modifcia nada"; close: "Automático"; selector: "Inicio y barra lateral".
- L4: trigger: "con la fecha del corte3 cierra"; scope: "Todo (solo lectura total)".
- L5 (grace period after corte 3 end): "podemos hacer una seman despeu osea 7 dias". S2 rewritten; T2 reopened mid-flight.
- L6 (lock unit): "semestre completo". S2 assumption confirmed, no code change.
- L8 (parent evidence, T2 review): `periods.end` is only ever the listPeriods default (first open + 90 days) and no function edits it, so locking on it would lock on an invented date. The user's "la fecha del corte3" is the Campus corte date shown on the home screen (commit 11a41fb). S2 rewritten to use the Campus date; T2 reopened. Because the lock no longer depends on `periods`, creating a never-opened course's default cortes in a locked semester is allowed (internal scaffolding, not a user modification) so the course can still be viewed.
- L9 (late first sync, after the verifier found sync could lock mid-plan): question "Si sincronizás con el Campus y el corte 3 de ese semestre ya cerró hace más de 7 días ..., ¿qué hacemos?" — user chose "Importar todo y después cerrar (recomendado)". S5 rewritten; replaces the a29c4c7 whole-plan projected refusal.
- L7 (verification): user agreed ("vale") to a final manual check in staging (`notazod-test.db`) before the change reaches the real database; automated tests use temporary SQLite files only.
