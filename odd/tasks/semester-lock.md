# Semester switcher and semester lock

Lets the teacher pick which semester to view (home and sidebar) and makes a finished semester fully read-only.
A semester locks automatically once the corte 3 end date of its courses has passed; the lock is permanent.

## Specs

- S1 Semester switcher. User: "quieor poder cambiar de semestre y ya osea ver 2026 1 o 2026 2". One selector, placed in "Inicio y barra lateral": changing it changes both the home course list/agenda and the sidebar course list. It lists every semester that has courses (plus the current one), newest first, and defaults to `currentSemester()` (`app/src/lib/campusSync.ts:40`).
- S2 Automatic lock trigger. User: "con la fecha del corte3 cierra" (answer to "¿Qué dispara el cierre definitivo del semestre?"; closing mode chosen: "Automático"). A semester is locked when today's local date is after the latest corte 3 (`periods.number = 3`) `end` date among that semester's courses. The end date itself is still editable (lock starts the next day). Assumption pending user confirmation: the semester, not each course, is the lock unit, and the latest corte 3 end among its courses decides.
- S3 Lock is permanent. User: "despeus de que se acab el semstre ya no no se modifcia nada" (answer to "¿Se puede reabrir un semestre cerrado?"). No reopen action exists in the UI or the data layer.
- S4 Lock scope: "Todo (solo lectura total)" = "Notas, actividades, asistencia, estudiantes, grupos, Campus y borrar curso". In a locked semester no grade, activity, period (dates, percentages, open/close), attendance (roll call, corrections), student, group, course (rename, color, delete) or Campus action (sync into it, upload grades, verify) may change data. The original request also says "ya no poder subir ni modificar".
- S5 Enforced in the data layer, not only hidden in the UI: every mutating function in `app/src/lib/db.ts` that touches a course in a locked semester rejects with the error message `El semestre {semester} está cerrado: no se puede modificar.` and leaves stored data unchanged. Campus sync must not create or update courses in a locked semester.
- S6 Read-only UI: viewing a locked semester shows a visible "Semestre cerrado" badge (home, sidebar header and course view); editing controls are disabled or hidden, grades still display, and read-only exports (PNG/CSV) keep working.

## Tasks

- T1 S1 — semester switcher state in `App.tsx` (home + sidebar). route: worker. commit: —
- T2 S2, S3, S5 — pure lock rule in a new lib module + data-layer guards in `db.ts` with tests. route: worker. Risk: item 6/3 (shared write paths). commit: —
- T3 S4, S6 — read-only UI for locked semesters in `App.tsx`. route: worker, after T1 and T2. commit: —

## Log

- L1 (original request): "quiero guardar las notas de pasados la idea estener data de eso que se podria analisar despues como podemos hacerlo"
- L2 (scope answer): "quieor poder cambiar de semestre y ya osea ver 2026 1 o 2026 2 y cuando se termina cerrar ya no poder subir ni modificar" / "solo quiero guardar no quiero nada de anlizas" / export identity: "Siempre con datos" (export not in scope).
- L3: blocks "Notas y actividades"; reopen: "despeus de que se acab el semstre ya no no se modifcia nada"; close: "Automático"; selector: "Inicio y barra lateral".
- L4: trigger: "con la fecha del corte3 cierra"; scope: "Todo (solo lectura total)".
