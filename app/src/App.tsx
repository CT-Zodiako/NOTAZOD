import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { check, Update } from "@tauri-apps/plugin-updater";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ActionIcon,
  AppShell,
  Badge,
  Button,
  Card,
  Checkbox,
  Container,
  Loader,
  Group,
  Menu,
  Modal,
  Notification,
  NumberInput,
  Popover,
  Portal,
  Progress,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
  Tooltip,
  useMantineColorScheme,
  VisuallyHidden,
} from "@mantine/core";
import { assignStudentToGroup, AttendanceHistoryEntry, AttendanceMark, AttendanceSession, AttendanceTotal, copyGroupsFromPeriod, correctAttendance, courseAttendanceTotals, Course, createAttendanceSession, listAttendanceHistory, listAttendanceMarks, listAttendanceSessions, COURSE_COLORS, CourseColor, setCourseColor, createCourse, createGradeItem, createGroup, createStudent, deleteCourse, deleteGrade, applyCourseSync, deleteGradeItem, deleteGroup, exportBackup, loadSyncCourses, SyncResult, Grade, GradeHistoryEntry, GradeItem, Group as StudentGroup, GroupMembership, initDatabase, listCampusModuleInfo, CampusGroupModuleInfo, listCourses, listGradeHistory, listGradeItems, listGrades, listGroupMemberships, listGroups, listPeriods, listStudents, Period, renameGradeItem, renameGroup, saveGrade, saveGroupGrade, setPeriodClosed, stageRestore, Student, undoLastGrade, updatePeriod, isSemesterLocked } from "./lib/db";
import { CampusReport, CheckGroup, openCampusWindow, readCampusCourses, runCampusCheck, runCampusUpload } from "./lib/campus";
import { currentSemester, planCourseSync, SyncAction } from "./lib/campusSync";
import { courseModuleSummary, homePeriodStrip, localIsoDate, PeriodState } from "./lib/moduleInfo";
import { semesterOptions } from "./lib/semesters";
import { hasErrors, StudentDraft, StudentValidation, validateStudent } from "./lib/validation";
import { campusStateFor, COURSE_COLOR_SWATCHES, courseColorStyle, countByFilter, hasPendingGrade, heatTint, isAtRisk, matchesFilter, STUDENT_FILTER, StudentFilter, StudentStatus } from "./lib/studentList";
import { ExportKind, gradeTemplateFile, periodImageFileName, saveExportAndConfirm, saveToDownloads, singleFlight } from "./lib/exportFile";
import { buildWeek, dayLabel, formatTime, nextClass, nextClassLabel, weekdayName } from "./lib/schedule";
import { AttendanceState, choiceStates, DEFAULT_SESSION_HOURS, describeRollCallMark, hourRangeLabel, hourStartLabel, nextToCall, RollCallChoice, RollCallMarks, rollCallKeyAction, rollCallPendingLabel, rollCallRows, rollCallTimingLabel, toggleCorrectionHour, courseTotalLabel, defaultSessionTiming, describeHistoryEntry, formatSessionDate, isValidSessionHours, MAX_SESSION_HOURS, MIN_SESSION_HOURS, resizeStates, rollCallDefaults, rollCallSummary, sessionLabel, stateCounts, toggleHour } from "./lib/attendance";
import { SEMESTER_CLOSED_LABEL, semesterLockError, semestersToCheck } from "./lib/semesterLockView";
import { semesterLockedMessage } from "./lib/semesterLock";

const studentFilterOptions: { key: StudentFilter; label: string; description: string }[] = [
  { key: STUDENT_FILTER.ALL, label: "Todos", description: "Todos los estudiantes del corte" },
  { key: STUDENT_FILTER.RISK, label: "En riesgo", description: "Nota del corte menor a 3,0" },
  { key: STUDENT_FILTER.PENDING, label: "Pendientes", description: "Con notas pendientes en este corte" },
  { key: STUDENT_FILTER.CAMPUS, label: "Sin subir", description: "Sin subir al Campus (último Verificar Campus)" },
];

// Outline icons (24x24, stroke = currentColor) for the global actions (course sidebar and home ⋯ menu).
const ICON_PATHS = {
  plus: "M12 5v14M5 12h14",
  sync: "M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5",
  check: "M9 11l3 3L22 4M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  external: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
  download: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  clock: "M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20M12 6v6l4 2",
  code: "M16 18l6-6-6-6M8 6l-6 6 6 6",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4",
  moon: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",
  dots: "M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0",
  chevronRight: "m9 18 6-6-6-6",
  chevronLeft: "m15 18-6-6 6-6",
  close: "M18 6 6 18M6 6l12 12",
  rollCall: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M10 3h4a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1M9 14l2 2 4-4",
  calendar: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M16 2v4M8 2v4M3 10h18",
  history: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2",
} as const;

function Icon({ name, size = 16 }: { name: keyof typeof ICON_PATHS; size?: number }) {
  return <svg className="action-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={ICON_PATHS[name]} /></svg>;
}

// S6: an editing control a locked semester disables says why on hover (App.css lets the wrapper get the hover).
function LockHint({ locked, label = SEMESTER_CLOSED_LABEL, children }: { locked: boolean; label?: string; children: ReactNode }) {
  if (!locked) return children;
  return <Tooltip label={label} withinPortal><span className="lock-hint">{children}</span></Tooltip>;
}

const campusStateLabels = { uploaded: "✓ Subida", missing: "Falta", different: "Distinta" } as const;
const periodStateLabels: Record<PeriodState, string> = { open: "Abierto", closed: "Cerrado", upcoming: "Próximo" };

const emptyStudent: StudentDraft = {
  fullName: "",
  code: "",
  documentId: "",
  institutionalEmail: "",
  personalEmail: "",
};

function parseGrade(value: string) {
  const normalized = value.trim().replace(",", ".");
  if (!normalized) return { empty: true } as const;
  if (!/^\d*(\.\d)?$/.test(normalized)) return { error: "Usá un número de 0,0 a 5,0." } as const;
  const number = Number(normalized);
  if (number < 0 || number > 5) return { error: "La nota debe estar entre 0,0 y 5,0." } as const;
  return { value: Math.round(number * 10) / 10 } as const;
}

function App() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const [courses, setCourses] = useState<Course[]>([]);
  // Corte dates and module components of the synced Campus groups (S4, S5), reloaded with the home data.
  const [moduleInfo, setModuleInfo] = useState<CampusGroupModuleInfo[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [periods, setPeriods] = useState<Period[]>([]);
  const [periodIndex, setPeriodIndex] = useState(0);
  const [gradeItems, setGradeItems] = useState<GradeItem[]>([]);
  const [itemsByPeriod, setItemsByPeriod] = useState<Record<string, GradeItem[]>>({});
  const [grades, setGrades] = useState<Grade[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [loading, setLoading] = useState(true);
  const [courseModal, setCourseModal] = useState(false);
  const [deleteCourseModal, setDeleteCourseModal] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deleteCourseError, setDeleteCourseError] = useState("");
  const [studentModal, setStudentModal] = useState(false);
  const [studentDetailModal, setStudentDetailModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);
  const [activityModal, setActivityModal] = useState(false);
  const [renameModal, setRenameModal] = useState(false);
  const [renameItem, setRenameItem] = useState<GradeItem | null>(null);
  const [renameName, setRenameName] = useState("");
  const [deleteActivityConfirm, setDeleteActivityConfirm] = useState(false);
  const [deleteActivityError, setDeleteActivityError] = useState("");
  const [campusModal, setCampusModal] = useState(false);
  const [campusState, setCampusState] = useState<"idle" | "checking" | "preview" | "saving" | "done" | "error">("idle");
  const [campusReport, setCampusReport] = useState<CampusReport | null>(null);
  const [campusError, setCampusError] = useState("");
  const [campusStatus, setCampusStatus] = useState("");
  const [syncModal, setSyncModal] = useState(false);
  const [checkModal, setCheckModal] = useState(false);
  const [checkState, setCheckState] = useState<"idle" | "checking" | "done" | "error">("idle");
  const [checkGroups, setCheckGroups] = useState<CheckGroup[]>([]);
  const [checkError, setCheckError] = useState("");
  const [syncState, setSyncState] = useState<"idle" | "reading" | "preview" | "applying" | "done" | "error">("idle");
  const [syncPlan, setSyncPlan] = useState<SyncAction[]>([]);
  const [syncResults, setSyncResults] = useState<SyncResult[]>([]);
  const [syncError, setSyncError] = useState("");
  const [activityName, setActivityName] = useState("");
  const [exportModal, setExportModal] = useState(false);
  const [exportError, setExportError] = useState("");
  // Confirms where an export was saved (or why it failed); shown above any open modal.
  const [exportNotice, setExportNotice] = useState<{ id: number; type: "success" | "error"; text: string } | null>(null);
  const [exportSaving, setExportSaving] = useState(false);
  // One export at a time, from the first click until the file is saved (generation included).
  const [runExport] = useState(() => singleFlight(setExportSaving));
  const [templateModal, setTemplateModal] = useState(false);
  const [templateColumns, setTemplateColumns] = useState<string[]>(["code", "name", "email"]);
  const [exportColumns, setExportColumns] = useState<string[]>(["code", "periodGrade"]);
  const [name, setName] = useState("");
  const [studentSearch, setStudentSearch] = useState("");
  const [semester, setSemester] = useState("2026-2");
  const [student, setStudent] = useState<StudentDraft>(emptyStudent);
  const [studentErrors, setStudentErrors] = useState<StudentValidation>({});
  const [gradeModal, setGradeModal] = useState(false);
  const [gradeItem, setGradeItem] = useState<GradeItem | null>(null);
  const [gradeIndex, setGradeIndex] = useState(0);
  const [gradeHistoryModal, setGradeHistoryModal] = useState(false);
  const [gradeHistory, setGradeHistory] = useState<GradeHistoryEntry[]>([]);
  const [gradeValue, setGradeValue] = useState("");
  const [gradeError, setGradeError] = useState("");
  const gradeInputRef = useRef<HTMLInputElement>(null);
  const [splitModal, setSplitModal] = useState(false);
  const [rouletteModal, setRouletteModal] = useState(false);
  const [rouletteSpinning, setRouletteSpinning] = useState(false);
  const [rouletteWinner, setRouletteWinner] = useState<Student | null>(null);
  const [rouletteDisplayName, setRouletteDisplayName] = useState("");
  const [rouletteVoiceEnabled, setRouletteVoiceEnabled] = useState(true);
  const rouletteIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rouletteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activityPercent, setActivityPercent] = useState(40);
  const [examPercent, setExamPercent] = useState(60);
  const [error, setError] = useState("");
  const [paletteCourseId, setPaletteCourseId] = useState<string | null>(null);
  const [updateModal, setUpdateModal] = useState(false);
  const [updateState, setUpdateState] = useState<"checking" | "none" | "available" | "installing" | "installed" | "error">("checking");
  const [pendingUpdate, setPendingUpdate] = useState<Update | null>(null);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateError, setUpdateError] = useState("");
  const [backupMessage, setBackupMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [fatalStartupError, setFatalStartupError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"list" | "groups" | "attendance">("list");
  const [rollCallModal, setRollCallModal] = useState(false);
  // Bumped after a roll call is saved so the Asistencia view reloads and shows that session.
  const [attendanceReload, setAttendanceReload] = useState(0);
  const [attendanceFocus, setAttendanceFocus] = useState<string | null>(null);
  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [memberships, setMemberships] = useState<GroupMembership[]>([]);
  const [groupManageModal, setGroupManageModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [renameGroupTarget, setRenameGroupTarget] = useState<StudentGroup | null>(null);
  const [renameGroupName, setRenameGroupName] = useState("");
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<StudentGroup | null>(null);
  const [copyGroupsSourceId, setCopyGroupsSourceId] = useState<string | null>(null);
  const [copyGroupsSourceModal, setCopyGroupsSourceModal] = useState(false);
  const [copyGroupsConfirm, setCopyGroupsConfirm] = useState(false);
  const [copyGroupsError, setCopyGroupsError] = useState("");
  const groupDropInFlightRef = useRef(false);
  const [groupGradeModal, setGroupGradeModal] = useState(false);
  const [groupGradeGroupId, setGroupGradeGroupId] = useState<string | null>(null);
  const [groupGradeItemId, setGroupGradeItemId] = useState<string | null>(null);
  const [groupGradeValue, setGroupGradeValue] = useState("");
  const [groupGradeError, setGroupGradeError] = useState("");
  const [studentFilter, setStudentFilter] = useState<StudentFilter>(STUDENT_FILTER.ALL);
  // Result of the last "Verificar Campus" run in this session; null until one finishes.
  const [campusCheckResult, setCampusCheckResult] = useState<CheckGroup[] | null>(null);
  // Clock for the home agenda ("Hoy, …", Próxima clase); ticks only while the home screen is shown.
  const [now, setNow] = useState(() => new Date());
  // Semester shown on the home screen and in the sidebar (S1); one switcher changes both.
  const [selectedSemester, setSelectedSemester] = useState(() => currentSemester());
  // S6: lock state (isSemesterLocked) of the semesters the UI shows; bumping lockReload re-reads it.
  const [lockedSemesters, setLockedSemesters] = useState<Record<string, boolean>>({});
  const [lockReload, setLockReload] = useState(0);
  // Local day for the lock re-read; unlike the home clock it also ticks in course view (same string = no re-render).
  const [lockToday, setLockToday] = useState(() => localIsoDate(new Date()));

  useEffect(() => {
    const timer = setInterval(() => setLockToday(localIsoDate(new Date())), 60_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (selectedCourse) return;
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, [selectedCourse]);

  // S6: shown semester, open course's semester and the Campus sync target, re-read after course loads, Campus
  // syncs (courses and module info reload), a new day and a lock rejection (lockReload).
  const lockSemesters = semestersToCheck([selectedSemester, selectedCourse?.semester, currentSemester(now)]);
  const lockSemestersKey = lockSemesters.join("\n");
  useEffect(() => {
    let current = true;
    void Promise.allSettled(lockSemesters.map((semester) => isSemesterLocked(semester))).then((results) => {
      if (!current) return;
      // A failed read keeps the last known state of that semester.
      const read = results.flatMap((result, index) => result.status === "fulfilled" ? [[lockSemesters[index], result.value] as const] : []);
      setLockedSemesters((known) => ({ ...known, ...Object.fromEntries(read) }));
    });
    return () => { current = false; };
  }, [lockSemestersKey, lockToday, courses, moduleInfo, selectedCourse?.id, lockReload]);

  useEffect(() => {
    initDatabase()
      .then(() => listCourses())
      .then((loaded) => { setCourses(loaded); void reloadModuleInfo(); })
      .catch((error) => {
        const message = error && typeof error === "object" && "fatal" in error && (error as { fatal: boolean }).fatal
          ? (error as { message: string }).message
          : null;
        if (message) {
          setFatalStartupError(message);
        } else {
          setCourses([]);
        }
      })
      .finally(() => setLoading(false));
    void checkForUpdates(false);
  }, []);

  useEffect(() => () => stopRoulette(), []);

  useEffect(() => {
    if (!exportNotice) return;
    const timer = setTimeout(() => setExportNotice((current) => current?.id === exportNotice.id ? null : current), exportNotice.type === "success" ? 5000 : 8000);
    return () => clearTimeout(timer);
  }, [exportNotice]);

  // Saves an export to Downloads and confirms it with a notification; closeModal runs only once saved.
  function saveExport(kind: ExportKind, fileName: string, bytes: Uint8Array, closeModal: () => void) {
    return saveExportAndConfirm(kind, fileName, bytes, {
      save: saveToDownloads,
      notify: (notice) => setExportNotice({ id: Date.now(), ...notice }),
      onSaved: closeModal,
      logError: (error) => console.error("No se pudo guardar la exportación", error),
    });
  }

  // A failed read keeps what is shown; the home screen works the same without module info.
  async function reloadModuleInfo() {
    try { setModuleInfo(await listCampusModuleInfo()); } catch { /* keep the current module info */ }
  }

  // S4: a change the data layer refused because the semester is locked (it may have locked while this screen
  // was open) shows the lock message and re-reads the lock state; any other error gives null.
  function lockRejection(cause: unknown) {
    const message = semesterLockError(cause);
    if (message) setLockReload((value) => value + 1);
    return message;
  }

  async function handleExportBackup() {
    setBackupMessage(null);
    try {
      const destination = await save({
        defaultPath: `notazod-backup-${new Date().toISOString().replace(/[:.]/g, "-")}.db`,
        filters: [{ name: "Base de datos SQLite", extensions: ["db"] }],
      });
      if (!destination) return;
      await exportBackup(destination);
      setBackupMessage({ type: "success", text: "Copia de seguridad exportada correctamente." });
    } catch {
      setBackupMessage({ type: "error", text: "No se pudo exportar la copia de seguridad." });
    }
  }

  async function handleRestoreBackup() {
    setRestoreMessage(null);
    try {
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Base de datos SQLite", extensions: ["db"] }],
      });
      if (!selected || Array.isArray(selected)) return;
      await stageRestore(selected);
      setRestoreMessage({ type: "success", text: "Restauración pendiente. Cerrá y volvé a abrir NOTAZOD para aplicarla." });
    } catch {
      setRestoreMessage({ type: "error", text: "No se pudo preparar la restauración. Verificá que el archivo sea una base de datos SQLite válida." });
    }
  }

  async function handleDeleteCourse() {
    if (!selectedCourse || deleteConfirmation.trim() !== selectedCourse.name) return;
    setDeleteCourseError("");
    try {
      await deleteCourse(selectedCourse.id);
      setCourses((current) => current.filter((course) => course.id !== selectedCourse.id));
      setSelectedCourse(null);
      setDeleteConfirmation("");
      setDeleteCourseModal(false);
    } catch (error) {
      setDeleteCourseError(lockRejection(error) ?? `No se pudo eliminar el curso. No se borró ningún dato. Detalle: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function handleCreateCourse() {
    const trimmed = name.trim();
    if (!trimmed) return;
    try {
      const course = await createCourse(trimmed, semester.trim());
      await listPeriods(course.id);
      setCourses((current) => [...current, course]);
      setName("");
      setCourseModal(false);
      await openCourse(course);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo crear el curso. Verificá que nombre y semestre no estén repetidos.");
    }
  }

  // The new color is shown only after it is saved, so a failed save keeps the old one.
  async function handleCourseColor(course: Course, color: CourseColor) {
    setPaletteCourseId(null);
    if (color === course.color) return;
    try {
      await setCourseColor(course.id, color);
      setCourses((current) => current.map((item) => item.id === course.id ? { ...item, color } : item));
      setSelectedCourse((current) => current?.id === course.id ? { ...current, color } : current);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo guardar el color del curso.");
    }
  }

  async function openCourse(course: Course) {
    setSelectedCourse(course);
    const coursePeriods = await listPeriods(course.id);
    const initialIndex = Math.max(0, coursePeriods.findIndex((period) => !period.closed));
    const [courseStudents, allItems, courseGrades] = await Promise.all([listStudents(course.id), Promise.all(coursePeriods.map((period) => listGradeItems(course.id, period.id))), listGrades(course.id)]);
    const items = allItems[initialIndex];
    setPeriods(coursePeriods);
    setItemsByPeriod(Object.fromEntries(coursePeriods.map((period, index) => [period.id, allItems[index]])));
    setPeriodIndex(initialIndex);
    setActivityPercent(coursePeriods[initialIndex].activityPercent);
    setExamPercent(coursePeriods[initialIndex].examPercent);
    setStudents(courseStudents);
    setGradeItems(items);
    setGrades(courseGrades);
    await refreshGroupData(coursePeriods[initialIndex].id);
  }

  async function refreshGroupData(periodId: string) {
    const [periodGroups, periodMemberships] = await Promise.all([listGroups(periodId), listGroupMemberships(periodId)]);
    setGroups(periodGroups);
    setMemberships(periodMemberships);
  }

  function groupForStudent(studentId: string): StudentGroup | null {
    const membership = memberships.find((item) => item.studentId === studentId);
    if (!membership) return null;
    return groups.find((group) => group.id === membership.groupId) ?? null;
  }

  async function selectPeriod(index: number) {
    if (!selectedCourse || !periods[index]) return;
    setPeriodIndex(index);
    setActivityPercent(periods[index].activityPercent);
    setExamPercent(periods[index].examPercent);
    setGradeItems(await listGradeItems(selectedCourse.id, periods[index].id));
    const periodGroups = await listGroups(periods[index].id);
    const periodMemberships = await listGroupMemberships(periods[index].id);
    setGroups(periodGroups);
    setMemberships(periodMemberships);
  }

  function stopRoulette() {
    if (rouletteIntervalRef.current !== null) {
      clearInterval(rouletteIntervalRef.current);
      rouletteIntervalRef.current = null;
    }
    if (rouletteTimeoutRef.current !== null) {
      clearTimeout(rouletteTimeoutRef.current);
      rouletteTimeoutRef.current = null;
    }
  }

  function openRoulette() {
    if (!students.length) return;
    setRouletteWinner(null);
    setRouletteDisplayName("");
    setRouletteModal(true);
  }

  function closeRoulette() {
    stopRoulette();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setRouletteSpinning(false);
    setRouletteModal(false);
  }

  function speakRouletteWinner(name: string) {
    if (!rouletteVoiceEnabled || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(`Jugador ${name}, eliminado.`);
    utterance.lang = "es-CO";
    utterance.rate = 0.8;
    window.speechSynthesis.speak(utterance);
  }

  function spinRoulette() {
    if (!students.length || rouletteSpinning) return;
    stopRoulette();
    setRouletteWinner(null);
    setRouletteSpinning(true);
    rouletteIntervalRef.current = setInterval(() => {
      const randomStudent = students[Math.floor(Math.random() * students.length)];
      setRouletteDisplayName(randomStudent.fullName);
    }, 80);
    rouletteTimeoutRef.current = setTimeout(() => {
      stopRoulette();
      const winner = students[Math.floor(Math.random() * students.length)];
      setRouletteDisplayName(winner.fullName);
      setRouletteWinner(winner);
      setRouletteSpinning(false);
      speakRouletteWinner(winner.fullName);
    }, 1500);
  }

  function openSplitEditor() {
    if (!activePeriod) return;
    setActivityPercent(activePeriod.activityPercent);
    setExamPercent(activePeriod.examPercent);
    setSplitModal(true);
  }

  async function saveSplit() {
    if (!activePeriod || periodReadOnly || activityPercent + examPercent !== 100) return;
    try {
      await updatePeriod({ ...activePeriod, activityPercent, examPercent });
      setPeriods((current) => current.map((period) => period.id === activePeriod.id ? { ...period, activityPercent, examPercent } : period));
      setSplitModal(false);
    } catch (error) {
      setError(lockRejection(error) ?? "No se puede modificar un corte cerrado.");
    }
  }

  function periodState(period: Period) {
    return period.closed ? "locked" : "active";
  }

  async function togglePeriodClosed() {
    if (!activePeriod) return;
    const nextClosed = !activePeriod.closed;
    try {
      await setPeriodClosed(activePeriod.id, nextClosed);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo cerrar o reabrir el corte.");
      return;
    }
    setPeriods((current) => current.map((period) => period.id === activePeriod.id ? { ...period, closed: nextClosed ? 1 : 0 } : period));
  }

  function nextDefaultGroupName() {
    const numbers = groups.map((group) => {
      const match = /^Grupo (\d+)$/.exec(group.name);
      return match ? Number(match[1]) : 0;
    });
    const highest = numbers.length ? Math.max(...numbers) : 0;
    return `Grupo ${highest + 1}`;
  }

  async function handleCreateGroup() {
    if (!activePeriod || periodReadOnly) return;
    const name = newGroupName.trim() || nextDefaultGroupName();
    try {
      await createGroup(activePeriod.id, name);
      setNewGroupName("");
      await refreshGroupData(activePeriod.id);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo crear el grupo. Verificá que el nombre no esté repetido en este corte.");
    }
  }

  function openRenameGroup(group: StudentGroup) {
    setRenameGroupTarget(group);
    setRenameGroupName(group.name);
  }

  async function handleRenameGroup() {
    if (!renameGroupTarget || !renameGroupName.trim() || periodReadOnly || !activePeriod) return;
    try {
      await renameGroup(renameGroupTarget.id, renameGroupName.trim());
      setRenameGroupTarget(null);
      setRenameGroupName("");
      await refreshGroupData(activePeriod.id);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo renombrar el grupo.");
    }
  }

  function openDeleteGroupConfirm(group: StudentGroup) {
    if (periodReadOnly) return;
    setDeleteGroupTarget(group);
  }

  function openCopyGroupsModal() {
    setCopyGroupsSourceId(null);
    setCopyGroupsError("");
    setCopyGroupsSourceModal(true);
  }

  function closeCopyGroupsModal() {
    setCopyGroupsSourceModal(false);
    setCopyGroupsSourceId(null);
    setCopyGroupsError("");
  }

  function requestCopyGroups() {
    if (!activePeriod || !copyGroupsSourceId || periodReadOnly) return;
    setCopyGroupsError("");
    if (groups.length) {
      setCopyGroupsSourceModal(false);
      setCopyGroupsConfirm(true);
      return;
    }
    setCopyGroupsSourceModal(false);
    void handleCopyGroups();
  }

  async function handleCopyGroups() {
    if (!activePeriod || !copyGroupsSourceId) return;
    setCopyGroupsConfirm(false);
    try {
      await copyGroupsFromPeriod(copyGroupsSourceId, activePeriod.id);
      setCopyGroupsSourceId(null);
      setCopyGroupsError("");
      await refreshGroupData(activePeriod.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setCopyGroupsError(lockRejection(error) ?? (message ? `No se pudieron copiar los grupos: ${message}` : "No se pudieron copiar los grupos."));
    }
  }

  async function handleDeleteGroup(groupId: string) {
    if (!activePeriod || periodReadOnly) return;
    try {
      await deleteGroup(groupId);
      setGroups((current) => current.filter((group) => group.id !== groupId));
      setMemberships((current) => current.filter((membership) => membership.groupId !== groupId));
      await refreshGroupData(activePeriod.id);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo eliminar el grupo.");
    }
  }

  function openGroupGradeModal(groupId?: string) {
    setGroupGradeGroupId(groupId ?? null);
    setGroupGradeItemId(null);
    setGroupGradeValue("");
    setGroupGradeError("");
    setGroupGradeModal(true);
  }

  async function handleSaveGroupGrade() {
    if (!activePeriod || periodReadOnly) { setGroupGradeError(courseLocked ? SEMESTER_CLOSED_LABEL : "No se puede calificar un corte cerrado."); return; }
    if (!groupGradeGroupId) { setGroupGradeError("Elegí un grupo."); return; }
    if (!groupGradeItemId) { setGroupGradeError("Elegí una actividad."); return; }
    const members = memberships.filter((membership) => membership.groupId === groupGradeGroupId);
    if (!members.length) { setGroupGradeError("El grupo no tiene estudiantes."); return; }
    const parsed = parseGrade(groupGradeValue);
    if ("error" in parsed && parsed.error) { setGroupGradeError(parsed.error); return; }
    const value = "empty" in parsed ? 0 : parsed.value;
    const pending = "empty" in parsed ? 1 : 0;
    try {
      const updatedGrades = await saveGroupGrade(groupGradeGroupId, groupGradeItemId, value, pending);
      setGrades((current) => {
        const filtered = current.filter((grade) => !updatedGrades.some((updated) => updated.studentId === grade.studentId && updated.itemId === grade.itemId));
        return [...filtered, ...updatedGrades];
      });
      setGroupGradeModal(false);
      setGroupGradeGroupId(null);
      setGroupGradeItemId(null);
      setGroupGradeValue("");
      setGroupGradeError("");
    } catch (error) {
      const locked = lockRejection(error);
      const message = error instanceof Error ? error.message : "";
      if (locked) {
        setGroupGradeError(locked);
      } else if (message === "Period is closed") {
        setGroupGradeError("No se puede calificar: el corte está cerrado.");
      } else if (message) {
        setGroupGradeError(`No se pudo calificar al grupo: ${message}`);
      } else {
        setGroupGradeError("No se pudo calificar al grupo.");
      }
    }
  }

  async function handleDropOnGroup(groupId: string | null, studentId: string) {
    if (!activePeriod || periodReadOnly) return;
    if (groupDropInFlightRef.current) return;
    groupDropInFlightRef.current = true;
    const periodId = activePeriod.id;
    try {
      await assignStudentToGroup(periodId, studentId, groupId);
      setMemberships((current) => {
        const withoutStudent = current.filter((membership) => membership.studentId !== studentId);
        if (!groupId) return withoutStudent;
        return [...withoutStudent, { groupId, studentId }];
      });
      await refreshGroupData(periodId);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo asignar el estudiante al grupo.");
    } finally {
      groupDropInFlightRef.current = false;
    }
  }

  const activePeriod = periods[periodIndex];
  const activeState = activePeriod ? periodState(activePeriod) : "active";
  // S4, S6: a locked semester (shown on home/sidebar, the open course's, or the sync target) is read-only.
  const isLocked = (semester: string | undefined) => !!semester && lockedSemesters[semester] === true;
  const homeLocked = isLocked(selectedSemester);
  const courseLocked = isLocked(selectedCourse?.semester);
  const syncSemester = currentSemester(now);
  const syncLocked = isLocked(syncSemester);
  const periodReadOnly = activeState === "locked" || courseLocked;
  const semesterClosedBadge = <Badge color="gray" variant="light" className="semester-closed">{SEMESTER_CLOSED_LABEL}</Badge>;
  const examLabel = gradeItems.find((item) => item.isExam)?.name ?? "Parcial";
  const exportColumnOptions = [{ key: "code", label: "Código" }, { key: "name", label: "Nombre" }, ...gradeItems.map((item) => ({ key: String(item.id), label: String(item.name ?? item.id) })), { key: "periodGrade", label: "Nota del corte" }, { key: "accumulated", label: "Acumulada" }, { key: "final", label: "Nota final" }];
  const hasExportSelection = exportColumnOptions.some((column) => exportColumns.includes(column.key));
  const renameItemGradeCount = renameItem ? grades.filter((grade) => grade.itemId === renameItem.id).length : 0;
  const filteredStudents = students.filter((studentItem) => {
    const query = studentSearch.trim().toLowerCase();
    const matchesSearch = !query || [studentItem.fullName, studentItem.code, studentItem.institutionalEmail].some((value) => value.toLowerCase().includes(query));
    return matchesSearch;
  });
  const activeItemIds = gradeItems.map((item) => item.id);
  const statusFor = (studentItem: Student): StudentStatus => ({
    periodGrade: periodCalculation(studentItem.id).periodGrade,
    hasPending: hasPendingGrade(grades, studentItem.id, activeItemIds),
    campus: selectedCourse && activePeriod ? campusStateFor(campusCheckResult, selectedCourse.id, activePeriod.number, studentItem.code) : null,
  });
  const studentStatuses = new Map(filteredStudents.map((studentItem) => [studentItem.id, statusFor(studentItem)]));
  const filterCounts = countByFilter([...studentStatuses.values()]);
  const visibleStudents = filteredStudents.filter((studentItem) => matchesFilter(studentFilter, studentStatuses.get(studentItem.id)!));
  const sidebarCourses = courses.filter((course) => course.semester === selectedSemester || course.id === selectedCourse?.id);
  const semesterSelect = (
    <Select size="xs" w={110} aria-label="Semestre" allowDeselect={false} value={selectedSemester} data={semesterOptions(courses.map((course) => course.semester), currentSemester(now))} onChange={(value) => { if (value) setSelectedSemester(value); }} />
  );
  const courseSubtitle = selectedCourse ? [...(selectedCourse.campusGroups ?? []).map((group) => [group.group, group.room].filter(Boolean).join(" · ")), `Actividades ${activePeriod?.activityPercent ?? 40}% · ${examLabel} ${activePeriod?.examPercent ?? 60}%`].filter(Boolean).join(" · ") : "";

  function gradeFor(studentId: string, itemId: string) {
    return grades.find((grade) => grade.studentId === studentId && grade.itemId === itemId);
  }

  function gradeableStudentIndexes(itemId: string, gradesList: Grade[] = grades) {
    return students.map((_, index) => index).filter((index) => {
      const grade = gradesList.find((item) => item.studentId === students[index].id && item.itemId === itemId);
      return !grade || !!grade.pending;
    });
  }

  function periodCalculationFor(studentId: string, period: Period, items: GradeItem[]) {
    const activities = items.filter((item) => !item.isExam);
    const exam = items.find((item) => item.isExam);
    const activityAverage = activities.length ? activities.reduce((sum, item) => sum + (gradeFor(studentId, item.id)?.value ?? 0), 0) / activities.length : 0;
    const examValue = exam ? (gradeFor(studentId, exam.id)?.value ?? 0) : 0;
    return { activityAverage, examValue, periodGrade: activityAverage * period.activityPercent / 100 + examValue * period.examPercent / 100 };
  }

  function periodCalculation(studentId: string) {
    return activePeriod ? periodCalculationFor(studentId, activePeriod, itemsByPeriod[activePeriod.id] ?? gradeItems) : { activityAverage: 0, periodGrade: 0 };
  }

  function courseCalculation(studentId: string) {
    const periodWeights = [0.30, 0.35, 0.35];
    const gradesByPeriod = periods.map((period) => periodCalculationFor(studentId, period, itemsByPeriod[period.id] ?? []));
    const evaluated = periods.map((period, index) => period.closed ? gradesByPeriod[index].periodGrade * (periodWeights[index] ?? 0) : 0);
    const accumulated = periods.some((period) => period.closed) ? evaluated.reduce((sum, value) => sum + value, 0) : null;
    const final = periods.length === 3 && periods.every((period) => period.closed) ? evaluated.reduce((sum, value) => sum + value, 0) : null;
    return { accumulated, final };
  }

  function exportPeriodImage() {
    return runExport(savePeriodImage);
  }

  async function savePeriodImage() {
    if (!activePeriod || !students.length || !exportColumns.length) return;
    setExportError("");
    // Only columns available in the active period, in the same order as the column picker.
    const columns = exportColumnOptions.filter((column) => exportColumns.includes(column.key));
    if (!columns.length) return;
    const valueFor = (studentItem: Student, key: string) => {
      const calculation = periodCalculation(studentItem.id); const summary = courseCalculation(studentItem.id);
      if (key === "code") return studentItem.code; if (key === "name") return studentItem.fullName; if (key === "activityAverage") return calculation.activityAverage.toFixed(1).replace(".", ","); if (key === "periodGrade") return calculation.periodGrade.toFixed(1).replace(".", ","); if (key === "accumulated") return summary.accumulated === null ? "En curso" : summary.accumulated.toFixed(1).replace(".", ","); if (key === "final") return summary.final === null ? "En curso" : summary.final.toFixed(1).replace(".", ",");
      const grade = gradeFor(studentItem.id, key); return grade && !grade.pending && typeof grade.value === "number" ? grade.value.toFixed(1).replace(".", ",") : "—";
    };
    const headerFont = "700 16px sans-serif"; const bodyFont = "15px sans-serif";
    const rowHeight = 42; const padding = 24; const columnGap = 28; const maxColumnWidth = 320; const maxCanvasWidth = 8192;
    const measure = document.createElement("canvas").getContext("2d"); if (!measure) return;
    const rows = students.map((studentItem) => columns.map((column) => valueFor(studentItem, column.key)));
    const widths = columns.map((column, index) => {
      measure.font = headerFont; let width = measure.measureText(column.label).width;
      measure.font = bodyFont; rows.forEach((row) => { width = Math.max(width, measure.measureText(row[index]).width); });
      return Math.ceil(Math.min(maxColumnWidth, Math.max(48, width)));
    });
    const offsets = widths.reduce<number[]>((acc, _, index) => [...acc, index === 0 ? padding : acc[index - 1] + widths[index - 1] + columnGap], []);
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(maxCanvasWidth, Math.max(760, offsets[offsets.length - 1] + widths[widths.length - 1] + padding));
    canvas.height = 72 + students.length * rowHeight;
    const context = canvas.getContext("2d"); if (!context) return;
    const fit = (text: string, width: number) => {
      if (context.measureText(text).width <= width) return text;
      let cut = text; while (cut.length > 1 && context.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
      return `${cut}…`;
    };
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = "#18212f"; context.font = headerFont;
    columns.forEach((column, index) => context.fillText(fit(column.label, widths[index]), offsets[index], 42));
    context.strokeStyle = "#d9e0ea"; context.beginPath(); context.moveTo(16, 58); context.lineTo(canvas.width - 16, 58); context.stroke(); context.font = bodyFont;
    rows.forEach((row, rowIndex) => {
      const y = 88 + rowIndex * rowHeight;
      row.forEach((value, columnIndex) => { context.fillStyle = "#18212f"; context.fillText(fit(value, widths[columnIndex]), offsets[columnIndex], y); });
      if (rowIndex < students.length - 1) { context.strokeStyle = "#eef1f5"; context.beginPath(); context.moveTo(16, y + 14); context.lineTo(canvas.width - 16, y + 14); context.stroke(); }
    });
    let bytes: Uint8Array;
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("El lienzo no generó la imagen");
      bytes = new Uint8Array(await blob.arrayBuffer());
    } catch (cause) {
      console.error("No se pudo generar la imagen de exportación", cause);
      setExportError("No se pudo generar la imagen con esas columnas. Probá reducir la cantidad de campos.");
      return;
    }
    await saveExport("image", periodImageFileName(activePeriod.number), bytes, () => setExportModal(false));
  }

  function openRenameActivity(item: GradeItem) {
    if (periodReadOnly) return;
    setRenameItem(item); setRenameName(item.name); setDeleteActivityConfirm(false); setDeleteActivityError(""); setRenameModal(true);
  }

  async function handleDeleteActivity() {
    if (!renameItem || renameItem.isExam || !activePeriod || periodReadOnly) return;
    const removedId = renameItem.id;
    setDeleteActivityError("");
    try {
      await deleteGradeItem(removedId);
      const remove = (items: GradeItem[]) => items.filter((item) => item.id !== removedId);
      setGradeItems(remove); setItemsByPeriod((current) => ({ ...current, [activePeriod.id]: remove(current[activePeriod.id] ?? []) }));
      setGrades((current) => current.filter((grade) => grade.itemId !== removedId));
      setExportColumns((current) => current.filter((key) => key !== removedId));
      setRenameModal(false); setRenameItem(null); setDeleteActivityConfirm(false);
    } catch (error) {
      setDeleteActivityError(lockRejection(error) ?? `No se pudo eliminar la actividad. No se borró ningún dato. Detalle: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  function openCampusCheck() {
    setCheckGroups([]); setCheckError(""); setCampusStatus(""); setCheckState("idle"); setCheckModal(true);
  }

  async function runCheck() {
    setCheckError(""); setCampusStatus(""); setCheckState("checking");
    try {
      const result = await runCampusCheck(setCampusStatus);
      setCheckGroups(result);
      setCampusCheckResult(result);
      setCheckState("done");
    } catch (cause) {
      setCheckError(cause instanceof Error ? cause.message : String(cause));
      setCheckState("error");
    }
  }

  function openCourseSync() {
    setSyncPlan([]); setSyncResults([]); setSyncError(""); setCampusStatus(""); setSyncState("idle"); setSyncModal(true);
  }

  async function readCourseSync() {
    setSyncError(""); setCampusStatus(""); setSyncState("reading");
    try {
      const groups = await readCampusCourses(setCampusStatus);
      setSyncPlan(planCourseSync(groups, await loadSyncCourses(), currentSemester()));
      setSyncState("preview");
    } catch (cause) { setSyncError(cause instanceof Error ? cause.message : String(cause)); setSyncState("error"); }
  }

  async function applySync() {
    setSyncState("applying");
    try {
      setSyncResults(await applyCourseSync(syncPlan));
      setCourses(await listCourses());
      await reloadModuleInfo();
      setSyncState("done");
    } catch (cause) { setSyncError(lockRejection(cause) ?? (cause instanceof Error ? cause.message : String(cause))); setSyncState("error"); }
  }

  // S4 ("ya no poder subir"): the data layer does not guard Campus uploads, so the upload path re-reads the lock
  // itself and refuses with the lock message in the Campus error area.
  async function campusUploadLocked(semester: string) {
    if (!(await isSemesterLocked(semester))) return false;
    setCampusError(semesterLockedMessage(semester)); setCampusState("error"); setLockReload((value) => value + 1);
    return true;
  }

  async function openCampusUpload() {
    if (!selectedCourse) return;
    setCampusReport(null); setCampusError(""); setCampusState("idle"); setCampusModal(true);
    // A failed read leaves the modal idle; runCampus reads the lock again and reports its error.
    await campusUploadLocked(selectedCourse.semester).catch(() => false);
  }

  async function runCampus(save: boolean) {
    if (!selectedCourse) return;
    setCampusError(""); setCampusStatus(""); setCampusState(save ? "saving" : "checking");
    try {
      if (await campusUploadLocked(selectedCourse.semester)) return;
      const report = await runCampusUpload(selectedCourse.id, save, setCampusStatus);
      setCampusReport(report);
      setCampusState(save ? "done" : "preview");
    } catch (cause) {
      setCampusError(cause instanceof Error ? cause.message : String(cause));
      setCampusState("error");
    }
  }

  async function handleRenameActivity() {
    if (!renameItem || !renameName.trim() || periodReadOnly) return;
    try {
      await renameGradeItem(renameItem.id, renameName.trim());
      const update = (items: GradeItem[]) => items.map((item) => item.id === renameItem.id ? { ...item, name: renameName.trim() } : item);
      setGradeItems(update); setItemsByPeriod((current) => ({ ...current, [activePeriod!.id]: update(current[activePeriod!.id] ?? []) }));
      setRenameModal(false); setRenameItem(null);
    } catch (error) { setError(lockRejection(error) ?? "No se puede renombrar una actividad en un corte cerrado."); }
  }

  async function handleCreateActivity() {
    if (!selectedCourse || !activePeriod || !activityName.trim() || periodReadOnly) return;
    try {
      const item = await createGradeItem(selectedCourse.id, activePeriod.id, activityName.trim());
      const nextItems = [...(itemsByPeriod[activePeriod.id] ?? gradeItems), item];
      setItemsByPeriod((current) => ({ ...current, [activePeriod.id]: nextItems }));
      setGradeItems(nextItems);
      setActivityName("");
      setActivityModal(false);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo agregar la actividad en este corte.");
    }
  }

  function openStudentDetail(studentItem: Student) {
    setSelectedStudent(studentItem); setStudentDetailModal(true);
  }

  useEffect(() => {
    if (!gradeModal) return;
    requestAnimationFrame(() => {
      gradeInputRef.current?.focus();
      gradeInputRef.current?.select();
    });
  }, [gradeModal, gradeIndex]);

  function openGradeWalkthrough(item: GradeItem, studentIndex?: number) {
    const itemPeriod = periods.find((period) => period.id === item.periodId);
    if (!students.length || itemPeriod?.closed || courseLocked) return;
    let resolvedIndex = studentIndex;
    if (resolvedIndex === undefined) {
      const gradeableIndexes = gradeableStudentIndexes(item.id);
      if (!gradeableIndexes.length) { setError("No hay estudiantes por calificar en esta actividad."); return; }
      resolvedIndex = gradeableIndexes[0];
    }
    setGradeItem(item);
    setGradeIndex(resolvedIndex);
    const existing = gradeFor(students[resolvedIndex].id, item.id);
    setGradeValue(existing && !existing.pending ? String(existing.value).replace(".", ",") : "");
    setGradeError("");
    setGradeModal(true);
    void refreshGradeHistory(students[resolvedIndex].id, item.id);
  }

  async function commitGrade(direction: 1 | -1) {
    if (!gradeItem || !students.length) return;
    const gradePeriod = periods.find((period) => period.id === gradeItem.periodId);
    if (gradePeriod?.closed) { setGradeError("No se puede editar un corte cerrado."); return; }
    const parsed = parseGrade(gradeValue);
    if ("error" in parsed && parsed.error) { setGradeError(parsed.error); return; }
    const current = students[gradeIndex];
    const nextGrade: Grade = { studentId: current.id, itemId: gradeItem.id, value: "empty" in parsed ? 0 : parsed.value, pending: "empty" in parsed ? 1 : 0 };
    try {
      await saveGrade(nextGrade);
    } catch (error) {
      setGradeError(lockRejection(error) ?? "No se puede editar un corte cerrado.");
      return;
    }
    const updatedGrades = [...grades.filter((grade) => !(grade.studentId === nextGrade.studentId && grade.itemId === nextGrade.itemId)), nextGrade];
    advanceGradeWalkthrough(direction, updatedGrades);
  }

  async function clearGrade(direction: 1 | -1) {
    if (!gradeItem || !students.length) return;
    const gradePeriod = periods.find((period) => period.id === gradeItem.periodId);
    if (gradePeriod?.closed) { setGradeError("No se puede editar un corte cerrado."); return; }
    const current = students[gradeIndex];
    try {
      await deleteGrade(current.id, gradeItem.id);
    } catch (error) {
      setGradeError(lockRejection(error) ?? "No se puede editar un corte cerrado.");
      return;
    }
    const updatedGrades = grades.filter((grade) => !(grade.studentId === current.id && grade.itemId === gradeItem.id));
    setGrades(updatedGrades);
    await refreshGradeHistory(current.id, gradeItem.id);
    navigateGrade(direction, updatedGrades);
  }

  async function refreshGradeHistory(studentId: string, itemId: string) {
    const history = await listGradeHistory(studentId, itemId);
    setGradeHistory(history);
  }

  async function undoGrade() {
    if (!gradeItem || !students.length) return;
    const gradePeriod = periods.find((period) => period.id === gradeItem.periodId);
    if (gradePeriod?.closed) { setGradeError("No se puede editar un corte cerrado."); return; }
    const current = students[gradeIndex];
    let restored: Grade | null;
    try {
      restored = await undoLastGrade(current.id, gradeItem.id);
    } catch (error) {
      setGradeError(lockRejection(error) ?? "No se puede editar un corte cerrado.");
      return;
    }
    const updatedGrades = grades.filter((grade) => !(grade.studentId === current.id && grade.itemId === gradeItem.id));
    if (restored) updatedGrades.push(restored);
    setGrades(updatedGrades);
    setGradeValue(restored && !restored.pending ? String(restored.value).replace(".", ",") : "");
    setGradeError("");
    await refreshGradeHistory(current.id, gradeItem.id);
  }

  function openGradeHistory() {
    setGradeHistoryModal(true);
  }

  function formatHistoryState(value: number | null, pending: number | null) {
    if (value === null || pending === null) return "Sin nota";
    if (pending) return "Pendiente";
    return String(value).replace(".", ",");
  }

  function navigateGrade(direction: 1 | -1, gradesList: Grade[] = grades) {
    if (!gradeItem || !students.length) return;
    const nextIndex = Math.min(Math.max(gradeIndex + direction, 0), students.length - 1);
    setGradeIndex(nextIndex);
    const existing = gradesList.find((grade) => grade.studentId === students[nextIndex].id && grade.itemId === gradeItem.id);
    setGradeValue(existing && !existing.pending ? String(existing.value).replace(".", ",") : "");
    setGradeError("");
    void refreshGradeHistory(students[nextIndex].id, gradeItem.id);
  }

  function advanceGradeWalkthrough(direction: 1 | -1, updatedGrades: Grade[]) {
    if (!gradeItem) return;
    setGrades(updatedGrades);
    const gradeableIndexes = gradeableStudentIndexes(gradeItem.id, updatedGrades);
    const nextIndex = direction === 1
      ? gradeableIndexes.find((index) => index > gradeIndex)
      : [...gradeableIndexes].reverse().find((index) => index < gradeIndex);
    if (nextIndex === undefined) { setGradeModal(false); return; }
    setGradeIndex(nextIndex);
    const existing = updatedGrades.find((grade) => grade.studentId === students[nextIndex].id && grade.itemId === gradeItem.id);
    setGradeValue(existing && !existing.pending ? String(existing.value).replace(".", ",") : "");
    setGradeError("");
    void refreshGradeHistory(students[nextIndex].id, gradeItem.id);
  }

  function updateStudent(key: keyof StudentDraft, value: string) {
    setStudent((current) => ({ ...current, [key]: value }));
  }

  async function handleCreateStudent() {
    if (!selectedCourse) return;
    const validation = validateStudent(student, students);
    setStudentErrors(validation);
    if (hasErrors(validation)) return;
    try {
      const created = await createStudent({ ...student, courseId: selectedCourse.id });
      setStudents((current) => [...current, created]);
      setCourses((current) => current.map((course) => course.id === selectedCourse.id ? { ...course, students: course.students + 1 } : course));
      setStudent(emptyStudent);
      setStudentErrors({});
      setStudentModal(false);
    } catch (error) {
      setError(lockRejection(error) ?? "No se pudo agregar. Código, documento y correos deben ser únicos en el curso.");
    }
  }

  const field = (key: keyof StudentDraft, label: string, type = "text") => (
    <TextInput label={label} value={student[key]} type={type} required error={studentErrors[key]} onChange={(event) => updateStudent(key, event.currentTarget.value)} />
  );

  function templateFieldOptions() {
    const fixedFields: { key: string; label: string }[] = [
      { key: "code", label: "Código" },
      { key: "name", label: "Nombre" },
      { key: "email", label: "Correo institucional" },
      { key: "document", label: "Documento" },
      { key: "personalEmail", label: "Correo personal" },
    ];
    const gradeFields = gradeItems.map((item) => ({ key: String(item.id), label: String(item.name ?? item.id) }));
    const seen = new Set<string>();
    return [...fixedFields, ...gradeFields].filter((column) => {
      if (!column.key || seen.has(column.key)) return false;
      seen.add(column.key);
      return true;
    });
  }

  function toggleTemplateColumn(key: string, checked: boolean) {
    setTemplateColumns((current) => {
      const safeCurrent = Array.isArray(current) ? current.filter((value): value is string => typeof value === "string") : [];
      if (checked) return safeCurrent.includes(key) ? safeCurrent : [...safeCurrent, key];
      return safeCurrent.filter((value) => value !== key);
    });
  }

  function downloadGradeTemplate(format: "csv" | "xls") {
    return runExport(() => saveGradeTemplate(format));
  }

  async function saveGradeTemplate(format: "csv" | "xls") {
    if (!activePeriod || !students.length) return;
    const labels: Record<string, string> = { code: "Código", name: "Nombre", email: "Correo institucional", document: "Documento", personalEmail: "Correo personal" };
    const headers = templateColumns.map((key) => String(labels[key] ?? gradeItems.find((item) => item.id === key)?.name ?? key));
    const lines = [headers, ...students.map((studentItem) => templateColumns.map((key) => {
      const gradeItem = gradeItems.find((item) => item.id === key);
      if (gradeItem) {
        const existing = gradeFor(studentItem.id, gradeItem.id);
        return existing && !existing.pending ? String(existing.value) : "";
      }
      const value = key === "code" ? studentItem.code : key === "name" ? studentItem.fullName : key === "email" ? studentItem.institutionalEmail : key === "document" ? studentItem.documentId : key === "personalEmail" ? studentItem.personalEmail : "";
      return String(value ?? "");
    }))];
    const file = gradeTemplateFile(lines, format, activePeriod.number);
    await saveExport("grades", file.fileName, file.bytes, () => setTemplateModal(false));
  }

  async function checkForUpdates(showModal = true) {
    if (showModal) {
      setUpdateModal(true);
      setUpdateState("checking");
      setUpdateError("");
      setUpdateProgress(0);
      setPendingUpdate(null);
    }
    try {
      const update = await check();
      if (!update) {
        if (showModal) setUpdateState("none");
        return;
      }
      setPendingUpdate(update);
      setUpdateState("available");
      setUpdateModal(true);
    } catch (cause) {
      if (showModal) {
        setUpdateError(cause instanceof Error ? cause.message : String(cause));
        setUpdateState("error");
      }
    }
  }

  async function installUpdate() {
    if (!pendingUpdate) return;
    setUpdateState("installing");
    setUpdateProgress(0);
    setUpdateError("");
    try {
      let downloaded = 0;
      let total = 0;
      await pendingUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? 0;
        if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          setUpdateProgress(total ? Math.round((downloaded / total) * 100) : 0);
        }
        if (event.event === "Finished") setUpdateProgress(100);
      });
      setUpdateState("installed");
    } catch (cause) {
      setUpdateError(cause instanceof Error ? cause.message : String(cause));
      setUpdateState("error");
    }
  }

  if (fatalStartupError) {
    return (
      <Container size="sm" py="xl">
        <Stack gap="md">
          <Title order={2} c="red">No se pudo abrir NOTAZOD</Title>
          <Text role="alert">
            La restauración de la copia de seguridad falló y no se pudo confirmar que la base de datos activa quedara intacta.
            Por seguridad, NOTAZOD no abrió ninguna base de datos para evitar crear una vacía.
          </Text>
          <Text size="sm" c="dimmed">{fatalStartupError}</Text>
          <Text size="sm">
            Contactá soporte técnico y conservá el archivo de respaldo mencionado arriba antes de intentar nada más.
          </Text>
        </Stack>
      </Container>
    );
  }

  // Home agenda (S2-S5): the selected semester's courses feed the banner, the week and the main list.
  const homeSemester = selectedSemester;
  const homeCourses = courses.filter((course) => course.semester === homeSemester);
  const homeWeek = buildWeek(homeCourses);
  const homePeriods = homePeriodStrip(moduleInfo, homeCourses.map((course) => course.id), localIsoDate(now));
  const studentCountLabel = (count: number) => `${count} ${count === 1 ? "estudiante" : "estudiantes"}`;
  const renderHomeCourses = (list: Course[]) => (
    <nav className="home-courses" aria-label="Cursos">
      {list.map((course) => {
        const summary = courseModuleSummary(moduleInfo, course.id);
        return (
          <Tooltip key={course.id} label={course.name} openDelay={300} withinPortal>
            <button type="button" className="home-course" style={courseColorStyle(course.color) as CSSProperties} aria-label={[`${course.name}, ${studentCountLabel(course.students)}`, summary].filter(Boolean).join(". ")} onClick={() => void openCourse(course)}>
              <span className="home-dot" aria-hidden="true" />
              <span className="home-course-body">
                <b>{course.name}</b>
                {summary ? <span className="home-course-info">{summary}</span> : null}
              </span>
              <small>{course.students}</small>
            </button>
          </Tooltip>
        );
      })}
    </nav>
  );

  const darkTheme = colorScheme === "dark";
  const themeSwitch = (
    <Switch
      className="theme-switch"
      size="md"
      labelPosition="left"
      label={darkTheme ? "Tema oscuro" : "Tema claro"}
      checked={darkTheme}
      onChange={(event) => setColorScheme(event.currentTarget.checked ? "dark" : "light")}
      thumbIcon={<Icon name={darkTheme ? "moon" : "sun"} size={12} />}
    />
  );

  return (
    <AppShell header={selectedCourse ? undefined : { height: 48 }} navbar={selectedCourse ? { width: 260, breakpoint: "xs" } : undefined} padding="md">
      {selectedCourse ? (
        <AppShell.Navbar className="course-sidebar" aria-label="Panel del curso">
          <div className="theme-row">{themeSwitch}</div>
          <button type="button" className="sidebar-back" onClick={() => { setSelectedCourse(null); setGroups([]); setMemberships([]); setViewMode("list"); }}>← Volver a cursos</button>
          <div>
            <div className="sidebar-semester"><p className="sidebar-label">Cursos</p>{semesterSelect}</div>
            {homeLocked ? semesterClosedBadge : null}
            <nav className="sidebar-courses" aria-label="Cursos">
              {sidebarCourses.map((course) => (
                <div key={course.id} className="sidebar-course-row" data-selected={course.id === selectedCourse.id || undefined} style={courseColorStyle(course.color) as CSSProperties}>
                  <LockHint locked={isLocked(course.semester)}>
                  <Popover opened={paletteCourseId === course.id} onChange={(opened) => setPaletteCourseId(opened ? course.id : null)} position="bottom-start" shadow="md" withinPortal>
                    <Popover.Target>
                      <button type="button" className="course-dot" aria-label={`Color de ${course.name}: ${COURSE_COLOR_SWATCHES[course.color].label}`} aria-haspopup="true" aria-expanded={paletteCourseId === course.id} disabled={isLocked(course.semester)} onClick={() => setPaletteCourseId((current) => current === course.id ? null : course.id)} />
                    </Popover.Target>
                    <Popover.Dropdown className="course-palette">
                      <div role="group" aria-label={`Elegir color de ${course.name}`}>
                        {COURSE_COLORS.map((color) => (
                          <button key={color} type="button" className="course-swatch" style={courseColorStyle(color) as CSSProperties} aria-label={COURSE_COLOR_SWATCHES[color].label} aria-pressed={course.color === color} onClick={() => void handleCourseColor(course, color)} />
                        ))}
                      </div>
                    </Popover.Dropdown>
                  </Popover>
                  </LockHint>
                  <Tooltip label={course.name} openDelay={300} position="right" withinPortal>
                    <button type="button" className="sidebar-course" aria-current={course.id === selectedCourse.id ? "page" : undefined} onClick={() => void openCourse(course)}>
                      <span>{course.name}</span><small>{course.students}</small>
                    </button>
                  </Tooltip>
                </div>
              ))}
            </nav>
          </div>
          <div>
            <p className="sidebar-label">Mostrar</p>
            <div className="sidebar-filters" role="group" aria-label="Filtrar estudiantes">
              {studentFilterOptions.map((option) => {
                const unavailable = option.key === STUDENT_FILTER.CAMPUS && !campusCheckResult;
                return (
                  <Tooltip key={option.key} label={option.description} openDelay={300} withinPortal>
                    <button type="button" className="sidebar-filter" data-filter={option.key} aria-pressed={studentFilter === option.key} aria-describedby={`filter-${option.key}-description`} disabled={unavailable} onClick={() => setStudentFilter(option.key)}>
                      <b>{unavailable ? "" : filterCounts[option.key]}</b><span>{option.label}</span>
                      <span id={`filter-${option.key}-description`} hidden>{option.description}</span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
            {!campusCheckResult ? <Text size="xs" c="dimmed" mt={4}>Ejecutá "Verificar Campus" para ver qué notas faltan por subir.</Text> : null}
          </div>
          <div className="sidebar-actions">
            <p className="sidebar-label">Campus y datos</p>
            <button type="button" className="accent" onClick={() => setCourseModal(true)}><Icon name="plus" />Crear curso</button>
            <LockHint locked={syncLocked} label={`${SEMESTER_CLOSED_LABEL}: ${syncSemester}`}><button type="button" disabled={syncLocked} onClick={openCourseSync}><Icon name="sync" />Sincronizar cursos</button></LockHint>
            <LockHint locked={courseLocked}><button type="button" disabled={courseLocked} onClick={openCampusCheck}><Icon name="check" />Verificar Campus</button></LockHint>
            <button type="button" onClick={() => void openCampusWindow()} aria-label="Abrir el Campus de Unimayor en una ventana de NOTAZOD"><Icon name="external" />Abrir Campus</button>
            <button type="button" onClick={() => void handleExportBackup()} aria-label="Exportar copia de seguridad de NOTAZOD"><Icon name="download" />Exportar copia de seguridad</button>
            <button type="button" onClick={() => void handleRestoreBackup()} aria-label="Restaurar copia de seguridad de NOTAZOD"><Icon name="upload" />Restaurar copia de seguridad</button>
            <button type="button" onClick={() => void checkForUpdates()} aria-label="Buscar actualizaciones de NOTAZOD"><Icon name="clock" />Buscar actualizaciones</button>
            <button type="button" onClick={() => void openUrl("https://github.com/CT-Zodiako/NOTAZOD")} aria-label="Abrir repositorio de NOTAZOD en GitHub"><Icon name="code" />GitHub</button>
          </div>
        </AppShell.Navbar>
      ) : (
      <AppShell.Header className="app-header">
        <Container size="xl" fluid className="header-inner">
          <img className="brand-logo" src="/branding/notazod-logo.png" alt="NOTAZOD" />
          <Group gap="xs" wrap="nowrap">
            {themeSwitch}
            <Menu shadow="md" width={260} position="bottom-end">
              <Menu.Target>
                <ActionIcon variant="subtle" color="gray" size="lg" aria-label="Más opciones"><Icon name="dots" /></ActionIcon>
              </Menu.Target>
              <Menu.Dropdown className="home-menu">
                <Menu.Item leftSection={<Icon name="external" />} onClick={() => void openCampusWindow()} aria-label="Abrir el Campus de Unimayor en una ventana de NOTAZOD">Abrir Campus</Menu.Item>
                <Menu.Item leftSection={<Icon name="check" />} disabled={homeLocked} rightSection={homeLocked ? <Text size="xs">{SEMESTER_CLOSED_LABEL}</Text> : null} onClick={openCampusCheck}>Verificar Campus</Menu.Item>
                <Menu.Divider />
                <Menu.Item leftSection={<Icon name="download" />} onClick={() => void handleExportBackup()} aria-label="Exportar copia de seguridad de NOTAZOD">Exportar copia de seguridad</Menu.Item>
                <Menu.Item leftSection={<Icon name="upload" />} onClick={() => void handleRestoreBackup()} aria-label="Restaurar copia de seguridad de NOTAZOD">Restaurar copia de seguridad</Menu.Item>
                <Menu.Divider />
                <Menu.Item leftSection={<Icon name="clock" />} onClick={() => void checkForUpdates()} aria-label="Buscar actualizaciones de NOTAZOD">Buscar actualizaciones</Menu.Item>
                <Menu.Item leftSection={<Icon name="code" />} onClick={() => void openUrl("https://github.com/CT-Zodiako/NOTAZOD")} aria-label="Abrir repositorio de NOTAZOD en GitHub">Ver proyecto en GitHub</Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Container>
      </AppShell.Header>
      )}
      <AppShell.Main>
        <Container size="xl" fluid>
          <Stack gap="md">
            {!selectedCourse ? (
              <div className="home-title">
                <Title order={1}>Hoy, {weekdayName(now.getDay())}</Title>
                <Group gap="xs">
                  {homeLocked ? semesterClosedBadge : null}
                  {semesterSelect}
                  <LockHint locked={syncLocked} label={`${SEMESTER_CLOSED_LABEL}: ${syncSemester}`}><Button variant="default" leftSection={<Icon name="sync" />} disabled={syncLocked} onClick={openCourseSync}>Sincronizar cursos</Button></LockHint>
                  <Button leftSection={<Icon name="plus" />} onClick={() => setCourseModal(true)}>Crear curso</Button>
                </Group>
              </div>
            ) : null}
            {error ? <Text c="red" role="alert">{error}</Text> : null}
            {backupMessage ? <Text c={backupMessage.type === "success" ? "green" : "red"} role="status">{backupMessage.text}</Text> : null}
            {restoreMessage ? <Text c={restoreMessage.type === "success" ? "green" : "red"} role="status">{restoreMessage.text}</Text> : null}
            {loading ? <Text c="dimmed">Cargando tus cursos…</Text> : null}
            {!selectedCourse ? (
              loading ? null : courses.length === 0 ? (
                <div className="home-empty">
                  <Text fw={700}>Todavía no tenés cursos.</Text>
                  <Text c="dimmed" size="sm">Usá Sincronizar cursos para traerlos del Campus o Crear curso para empezar uno.</Text>
                </div>
              ) : (() => {
                const nextSlot = nextClass(homeCourses, now);
                const nextCourse = nextSlot ? homeCourses.find((course) => course.id === nextSlot.slot.courseId) : undefined;
                return (
                  <>
                    {nextSlot && nextCourse ? (
                      <section className="home-next" aria-label="Próxima clase" style={courseColorStyle(nextCourse.color) as CSSProperties}>
                        <span className="home-dot" aria-hidden="true" />
                        <div className="home-next-body">
                          <span className="home-next-label">{nextClassLabel(nextSlot)}</span>
                          <b>{nextCourse.name}</b>
                          <Text c="dimmed" size="sm" truncate>{[nextSlot.slot.group, nextSlot.slot.room, studentCountLabel(nextCourse.students)].filter(Boolean).join(" · ")}</Text>
                        </div>
                        <Button rightSection={<Icon name="chevronRight" />} onClick={() => void openCourse(nextCourse)}>Abrir curso</Button>
                      </section>
                    ) : (
                      <section className="home-next" aria-label="Próxima clase" style={courseColorStyle("primary") as CSSProperties}>
                        <span className="home-dot" aria-hidden="true" />
                        <div className="home-next-body">
                          <span className="home-next-label">Próxima clase</span>
                          <Text c="dimmed" size="sm">Los horarios de tus cursos llegan del Campus con Sincronizar cursos.</Text>
                        </div>
                      </section>
                    )}
                    {homePeriods.length ? (
                      <section className="home-periods" aria-label="Fechas de los cortes">
                        {homePeriods.map((period) => (
                          <div key={period.period} className="home-period" data-state={period.state}>
                            <div className="home-period-head">
                              <b>Corte {period.period}</b>
                              <span className="home-period-state">{periodStateLabels[period.state]}</span>
                            </div>
                            <div className="home-period-dates">
                              <span>Apertura {period.opensLabel || "—"}</span>
                              <span>Cierre {period.closesLabel || "—"}</span>
                            </div>
                          </div>
                        ))}
                      </section>
                    ) : null}
                    <div className="home-week" style={{ "--week-columns": homeWeek.length } as CSSProperties}>
                      {homeWeek.map((column) => (
                        <section key={column.day} className="home-day" data-today={column.day === now.getDay() || undefined} aria-label={weekdayName(column.day)}>
                          <h3>{dayLabel(column.day)}</h3>
                          {column.slots.map((slot) => {
                            const slotCourse = homeCourses.find((course) => course.id === slot.courseId);
                            const time = `${formatTime(slot.start)}–${formatTime(slot.end)}`;
                            return (
                              <Tooltip key={`${slot.courseId}-${slot.start}-${slot.end}-${slot.room}`} label={[slot.courseName, time, slot.room].filter(Boolean).join(" · ")} openDelay={300} withinPortal>
                                <button type="button" className="home-slot" style={courseColorStyle(slot.color) as CSSProperties} onClick={() => { if (slotCourse) void openCourse(slotCourse); }}>
                                  <b>{slot.courseName}</b>
                                  <span>{time}</span>
                                  {slot.room ? <span>{slot.room}</span> : null}
                                </button>
                              </Tooltip>
                            );
                          })}
                        </section>
                      ))}
                    </div>
                    <section aria-label={`Todos los cursos ${homeSemester}`}>
                      <h2 className="home-heading">Todos los cursos · {homeSemester}</h2>
                      {homeCourses.length ? renderHomeCourses(homeCourses) : <Text c="dimmed" size="sm">No hay cursos del semestre {homeSemester}.</Text>}
                    </section>
                  </>
                );
              })()
            ) : (
              <Stack gap="md">
                <div className="course-header">
                  <div><Title order={1} className="course-title" style={courseColorStyle(selectedCourse.color) as CSSProperties}><span className="course-title-dot" aria-hidden="true" />{selectedCourse.name}</Title>{courseLocked ? semesterClosedBadge : null}<Text c="dimmed" size="sm" mt={4}>{courseSubtitle}</Text></div>
                  <Group gap="xs">
                    <LockHint locked={courseLocked}><Button leftSection={<Icon name="rollCall" />} disabled={!students.length || courseLocked} onClick={() => setRollCallModal(true)}>Tomar asistencia</Button></LockHint>
                    <LockHint locked={courseLocked}><Button color="green" variant="light" disabled={!students.length || courseLocked} onClick={openCampusUpload}>Subir al Campus</Button></LockHint>
                    <LockHint locked={courseLocked}><Menu shadow="md" width={240}><Menu.Target><Button color="pink" variant="filled" disabled={periodReadOnly}>Calificar ▾</Button></Menu.Target><Menu.Dropdown>{gradeItems.map((item) => <Menu.Item key={item.id} onClick={() => openGradeWalkthrough(item)}>Calificar {item.name}</Menu.Item>)}<Menu.Divider /><Menu.Item onClick={() => openGroupGradeModal()}>Calificar grupo</Menu.Item></Menu.Dropdown></Menu></LockHint>
                    <Menu shadow="md" width={220} position="bottom-end"><Menu.Target><Button variant="default" aria-label="Más acciones del curso">⋯</Button></Menu.Target><Menu.Dropdown><Menu.Item color="red" disabled={courseLocked} rightSection={courseLocked ? <Text size="xs">{SEMESTER_CLOSED_LABEL}</Text> : null} onClick={() => { setDeleteCourseError(""); setDeleteCourseModal(true); }}>Eliminar curso</Menu.Item></Menu.Dropdown></Menu>
                  </Group>
                </div>
                <Group justify="space-between" wrap="wrap">
                  {viewMode === "attendance" ? <div /> : <SegmentedControl aria-label="Cortes" value={activePeriod?.id ?? ""} data={periods.map((period) => ({ value: period.id, label: <span className={periodState(period) === "locked" ? "corte-locked" : undefined}>{`Corte ${period.number} · ${periodState(period) === "locked" ? "Cerrado" : "Abierto"}`}</span> }))} onChange={(value) => { const index = periods.findIndex((period) => period.id === value); if (index >= 0) void selectPeriod(index); }} />}
                  <SegmentedControl aria-label="Vista" value={viewMode} data={[{ value: "list", label: "Notas" }, { value: "groups", label: "Grupos" }, { value: "attendance", label: "Asistencia" }]} onChange={(value) => setViewMode(value === "groups" || value === "attendance" ? value : "list")} />
                </Group>
                {viewMode === "attendance" ? null : <Group justify="space-between" align="flex-end" wrap="wrap"><Group align="flex-end" wrap="wrap" gap="xs"><TextInput aria-label="Buscar estudiante" placeholder="Nombre, código o correo" value={studentSearch} onChange={(event) => setStudentSearch(event.currentTarget.value)} w={240} /><LockHint locked={courseLocked}><Button color="blue" variant="light" onClick={openSplitEditor} disabled={periodReadOnly}>Actividades {activePeriod?.activityPercent ?? 40}% · {examLabel} {activePeriod?.examPercent ?? 60}%</Button></LockHint><LockHint locked={courseLocked}><Button variant="default" disabled={periodReadOnly} onClick={() => setActivityModal(true)}>Agregar actividad</Button></LockHint><LockHint locked={courseLocked}><Button variant="default" disabled={courseLocked} onClick={() => setStudentModal(true)}>Agregar estudiante</Button></LockHint></Group><Group align="flex-end" wrap="wrap" gap="xs"><Button onClick={openRoulette} disabled={!students.length} style={{ background: "linear-gradient(90deg, #ff3b3b, #ff9500, #ffe135, #2ecc71, #3b82f6, #8b5cf6, #ec4899)", color: "#fff", border: "none", borderRadius: 8, fontWeight: 700, textShadow: "0 1px 2px rgba(0,0,0,0.35)" }}>Ruleta</Button><Menu shadow="md" width={220}><Menu.Target><Button color="violet" variant="light" disabled={!students.length}>Exportar</Button></Menu.Target><Menu.Dropdown><Menu.Item onClick={() => { setExportError(""); setExportModal(true); }}>Exportar imagen</Menu.Item><Menu.Item onClick={() => { setTemplateColumns(["code", "name", "email", ...gradeItems.map((item) => item.id)]); setTemplateModal(true); }}>Exportar planilla</Menu.Item></Menu.Dropdown></Menu><LockHint locked={courseLocked}><Button variant={activeState === "locked" ? "light" : "default"} color={activeState === "locked" ? "green" : "orange"} disabled={courseLocked} onClick={() => void togglePeriodClosed()}>{activeState === "locked" ? "Reabrir corte" : "Cerrar corte"}</Button></LockHint></Group></Group>}
                {viewMode === "attendance" ? (
                  <AttendanceView key={selectedCourse.id} courseId={selectedCourse.id} students={students} reload={attendanceReload} focusSessionId={attendanceFocus} locked={courseLocked} onLockError={lockRejection} />
                ) : viewMode === "groups" ? (() => {
                  const unassignedStudents = filteredStudents.filter((studentItem) => !groupForStudent(studentItem.id));
                  const renderUnassignedMember = (studentItem: Student) => (
                    <Group key={studentItem.id} gap="xs" wrap="nowrap">
                      <Text fw={600} size="sm" onClick={() => openStudentDetail(studentItem)} style={{ cursor: "pointer", flex: 1, minWidth: 0 }} truncate>{studentItem.fullName}</Text>
                      <Text size="xs" c="dimmed" style={{ minWidth: 70 }}>{studentItem.code}</Text>
                      {!periodReadOnly ? (
                        <Select
                          size="xs"
                          placeholder="Mover a grupo…"
                          searchable
                          maxDropdownHeight={220}
                          comboboxProps={{ withinPortal: true, position: "bottom-start" }}
                          scrollAreaProps={{ type: "always", scrollbarSize: 10 }}
                          data={[{ value: "__none__", label: "Sin grupo" }, ...groups.map((groupOption) => ({ value: groupOption.id, label: groupOption.name }))]}
                          value="__none__"
                          onChange={(value) => { if (!value || value === "__none__") return; void handleDropOnGroup(value, studentItem.id); }}
                          style={{ width: 160 }}
                        />
                      ) : null}
                    </Group>
                  );
                  const renderGroupMember = (studentItem: Student) => (
                    <Group key={studentItem.id} gap="xs" wrap="nowrap">
                      <Text fw={600} size="sm" onClick={() => openStudentDetail(studentItem)} style={{ cursor: "pointer", flex: 1, minWidth: 0 }} truncate>{studentItem.fullName}</Text>
                      {!periodReadOnly ? (
                        <Button size="xs" color="red" variant="subtle" onClick={() => void handleDropOnGroup(null, studentItem.id)}>Sacar del grupo</Button>
                      ) : null}
                    </Group>
                  );
                  const groupGrid = (
                    <Stack gap="md">
                      <Group align="flex-end">
                        <TextInput label="Nombre del grupo" placeholder="Ej. Grupo 1 (vacío = automático)" value={newGroupName} onChange={(event) => setNewGroupName(event.currentTarget.value)} disabled={periodReadOnly} />
                        <LockHint locked={courseLocked}><Button onClick={() => void handleCreateGroup()} disabled={periodReadOnly}>Crear grupo</Button></LockHint>
                        <LockHint locked={courseLocked}><Button variant="light" onClick={openCopyGroupsModal} disabled={periodReadOnly || periods.filter((period) => period.id !== activePeriod?.id).length === 0}>Copiar grupos</Button></LockHint>
                        <LockHint locked={courseLocked}><Button variant="default" onClick={() => setGroupManageModal(true)} disabled={!groups.length || courseLocked}>Renombrar o eliminar grupos</Button></LockHint>
                      </Group>
                      <SimpleGrid cols={{ base: 1, md: 2, lg: 3 }}>
                        {groups.map((group) => {
                          const memberStudents = filteredStudents.filter((studentItem) => groupForStudent(studentItem.id)?.id === group.id);
                          return (
                            <Card key={group.id} withBorder padding="sm">
                              <Stack gap="xs">
                                <Group justify="space-between">
                                  <Title order={5}>{group.name}</Title>
                                  <Group gap="xs">
                                    <LockHint locked={courseLocked}><Button size="xs" color="grape" variant="light" disabled={periodReadOnly} onClick={() => openGroupGradeModal(group.id)}>Calificar grupo</Button></LockHint>
                                    <LockHint locked={courseLocked}><Button size="xs" color="red" variant="light" disabled={periodReadOnly} onClick={() => openDeleteGroupConfirm(group)}>Eliminar grupo</Button></LockHint>
                                  </Group>
                                </Group>
                                {memberStudents.length ? (
                                  <Stack gap={4}>{memberStudents.map((studentItem) => renderGroupMember(studentItem))}</Stack>
                                ) : <Text c="dimmed" size="sm">Sin estudiantes en este grupo.</Text>}
                              </Stack>
                            </Card>
                          );
                        })}
                      </SimpleGrid>
                    </Stack>
                  );
                  if (!unassignedStudents.length) return groupGrid;
                  return (
                    <Group align="flex-start" wrap="nowrap" gap="md">
                      <div style={{ flex: "0 0 280px" }}>
                        <Card withBorder padding="sm">
                          <Stack gap="xs">
                            <Title order={5}>Estudiantes sin grupo</Title>
                            <Stack gap={4}>{unassignedStudents.map(renderUnassignedMember)}</Stack>
                          </Stack>
                        </Card>
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {groupGrid}
                      </div>
                    </Group>
                  );
                })() : visibleStudents.length ? (
                  <div>
                    <Table.ScrollContainer minWidth={760}>
                      <Table className="grade-table heat-table" highlightOnHover withTableBorder>
                        <Table.Thead><Table.Tr><Table.Th>#</Table.Th><Table.Th>Estudiante</Table.Th>{gradeItems.map((item) => <Table.Th key={item.id} className="editable-header heat-header" onClick={() => openRenameActivity(item)} title={courseLocked ? SEMESTER_CLOSED_LABEL : "Editar nombre"}>{item.name}{courseLocked ? null : " ✎"}</Table.Th>)}<Table.Th className="heat-header">Nota del corte</Table.Th><Table.Th className="heat-header">Acumulada</Table.Th>{activePeriod?.number === 3 ? <Table.Th className="heat-header">Nota final</Table.Th> : null}<Table.Th className="heat-header">Campus</Table.Th></Table.Tr></Table.Thead>
                        <Table.Tbody>{visibleStudents.map((item, studentIndex) => {
                          const status = studentStatuses.get(item.id)!;
                          const summary = courseCalculation(item.id);
                          return (
                            <Table.Tr key={item.id}>
                              <Table.Td>{studentIndex + 1}</Table.Td>
                              <Table.Td className="student-name-cell" onClick={() => openStudentDetail(item)} title="Ver información y notas"><b>{item.fullName}</b><small>{item.code} · {item.institutionalEmail}</small></Table.Td>
                              {gradeItems.map((gradeItem) => {
                                const grade = gradeFor(item.id, gradeItem.id);
                                const tint = heatTint(grade);
                                const tintStyle = tint.kind === "graded" ? { "--heat-color": `var(${tint.token})`, "--heat-percent": `${tint.percent}%` } as CSSProperties : undefined;
                                return <Table.Td key={gradeItem.id} className={`grade-cell heat-cell heat-${tint.kind}`} style={tintStyle} onClick={() => openGradeWalkthrough(gradeItem, students.findIndex((studentItem) => studentItem.id === item.id))} title={courseLocked ? SEMESTER_CLOSED_LABEL : activeState === "active" ? "Editar nota" : "Corte cerrado"}>{tint.kind === "graded" && grade ? grade.value.toFixed(1).replace(".", ",") : tint.kind === "pending" ? "Pend." : "—"}</Table.Td>;
                              })}
                              <Table.Td className={`period-grade-cell ${isAtRisk(status.periodGrade) ? "is-failing" : "is-passing"}`} title={activeState === "active" ? "Corte abierto: la nota puede cambiar" : "Corte cerrado"}>{status.periodGrade.toFixed(1).replace(".", ",")}</Table.Td>
                              <Table.Td className="summary-cell">{summary.accumulated === null ? <Text c="dimmed" span>—</Text> : summary.accumulated.toFixed(1).replace(".", ",")}</Table.Td>
                              {activePeriod?.number === 3 ? <Table.Td className="summary-cell">{summary.final === null ? <Text c="dimmed" span>En curso</Text> : <Badge color={summary.final < 3 ? "red" : "green"}>{summary.final.toFixed(1).replace(".", ",")}</Badge>}</Table.Td> : null}
                              <Table.Td className="summary-cell">{status.campus ? <span className={`campus-state campus-${status.campus}`}>{campusStateLabels[status.campus]}</span> : <Text c="dimmed" span>—</Text>}</Table.Td>
                            </Table.Tr>
                          );
                        })}</Table.Tbody>
                      </Table>
                    </Table.ScrollContainer>
                    <p className="heat-legend">0,0 <span aria-hidden="true" /> 5,0 · el color se intensifica cuanto más lejos está la nota de 3,0 · rayado = pendiente</p>
                  </div>
                ) : <Card withBorder><Text c="dimmed">{students.length ? "Ningún estudiante coincide con la búsqueda o el filtro." : "Este curso todavía no tiene estudiantes."}</Text></Card>}
              </Stack>
            )}
          </Stack>
        </Container>
      </AppShell.Main>
      <footer className="app-footer">
        <Text size="xs" c="dimmed">NOTAZOD V1 · Gestión académica offline</Text>
        <Button variant="subtle" size="compact-xs" onClick={() => void openUrl("https://github.com/CT-Zodiako/NOTAZOD")} aria-label="Abrir NOTAZOD en GitHub">Ver proyecto en GitHub</Button>
      </footer>

      <Modal opened={updateModal} onClose={() => setUpdateModal(false)} title="Actualizaciones" centered>
        <Stack>
          {updateState === "checking" ? <Text c="dimmed">Buscando actualizaciones…</Text> : null}
          {updateState === "none" ? <Text>Ya tenés la última versión instalada.</Text> : null}
          {updateState === "available" && pendingUpdate ? (
            <>
              <Text>Hay una versión nueva disponible: <b>{pendingUpdate.version}</b>.</Text>
              {pendingUpdate.body ? <Text size="sm" c="dimmed" className="update-notes">{pendingUpdate.body}</Text> : null}
              <Text size="xs" c="dimmed">La descarga puede tardar según tu conexión. No cierres NOTAZOD durante la instalación.</Text>
            </>
          ) : null}
          {updateState === "installing" ? (
            <>
              <Text>Descargando e instalando la versión {pendingUpdate?.version}…</Text>
              <Progress value={updateProgress} aria-label="Progreso de la descarga" />
            </>
          ) : null}
          {updateState === "installed" ? <Text c="green">La actualización se instaló. Cerrá y volvé a abrir NOTAZOD para usar la versión nueva.</Text> : null}
          {updateState === "error" ? (
            <>
              <Text c="red" role="alert">No se pudo completar la búsqueda de actualizaciones.</Text>
              {updateError ? <Text size="xs" c="dimmed">{updateError}</Text> : null}
            </>
          ) : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setUpdateModal(false)} disabled={updateState === "installing"}>Cerrar</Button>
            {updateState === "available" ? <Button onClick={() => void installUpdate()}>Descargar e instalar</Button> : null}
            {updateState === "error" ? <Button onClick={() => void checkForUpdates()}>Reintentar</Button> : null}
          </Group>
        </Stack>
      </Modal>
      <Modal opened={studentDetailModal} onClose={() => setStudentDetailModal(false)} title={selectedStudent?.fullName ?? "Estudiante"} centered size="lg"><Stack>{selectedStudent ? <><Text size="sm">Código: <b>{selectedStudent.code}</b></Text><Text size="sm">Documento: <b>{selectedStudent.documentId}</b></Text><Text size="sm">Correo institucional: <b>{selectedStudent.institutionalEmail}</b></Text><Text size="sm">Correo personal: <b>{selectedStudent.personalEmail}</b></Text>{periods.map((period) => <Card key={period.id} withBorder><Stack gap="xs"><Group justify="space-between"><Text fw={700}>Corte {period.number}</Text><Badge color={period.closed ? "gray" : "green"}>{period.closed ? "Cerrado" : "Abierto"}</Badge></Group>{(itemsByPeriod[period.id] ?? []).map((item) => { const grade = gradeFor(selectedStudent.id, item.id); return <Group key={item.id} justify="space-between"><Text size="sm">{item.name}</Text><Button size="xs" variant="light" disabled={Boolean(period.closed) || courseLocked} title={courseLocked ? SEMESTER_CLOSED_LABEL : undefined} onClick={() => { setStudentDetailModal(false); openGradeWalkthrough(item, students.findIndex((studentItem) => studentItem.id === selectedStudent.id)); }}>{grade ? (grade.pending ? "Pendiente 0,0" : grade.value.toFixed(1).replace(".", ",")) : "Sin nota"}</Button></Group>; })}</Stack></Card>)}</> : null}</Stack></Modal>
      <Modal opened={rouletteModal} onClose={closeRoulette} title={`Ruleta · ${selectedCourse?.name ?? ""}`} centered><Stack align="center"><Group justify="center"><Text c="dimmed" size="sm">{students.length} {students.length === 1 ? "estudiante" : "estudiantes"} en este curso</Text><Switch size="sm" label="Voz" checked={rouletteVoiceEnabled} onChange={(event) => setRouletteVoiceEnabled(event.currentTarget.checked)} /></Group>{rouletteWinner ? <Stack align="center" gap={4}><Title order={3}>Jugador {rouletteWinner.fullName}, eliminado</Title><Text size="sm" c="dimmed">Código: {rouletteWinner.code}</Text></Stack> : rouletteSpinning ? <Title order={3} c="dimmed">{rouletteDisplayName}</Title> : <Text c="dimmed">Presioná elegir al azar para empezar</Text>}<Group justify="flex-end"><Button variant="default" onClick={closeRoulette}>Cerrar</Button><Button onClick={spinRoulette} disabled={!students.length || rouletteSpinning}>{rouletteSpinning ? "Girando…" : "Elegir al azar"}</Button></Group></Stack></Modal>
      <Modal opened={deleteCourseModal} onClose={() => { setDeleteCourseModal(false); setDeleteConfirmation(""); setDeleteCourseError(""); }} title="Eliminar curso" centered><Stack><Text c="red">Esta acción elimina permanentemente estudiantes, actividades y notas.</Text><Text size="sm">Escribí exactamente <b>{selectedCourse?.name}</b> para confirmar.</Text><TextInput label="Confirmación" value={deleteConfirmation} onChange={(event) => setDeleteConfirmation(event.currentTarget.value)} autoFocus />{deleteCourseError ? <Text c="red" size="sm" role="alert">{deleteCourseError}</Text> : null}<Group justify="flex-end"><Button variant="default" onClick={() => setDeleteCourseModal(false)}>Cancelar</Button><Button color="red" onClick={() => void handleDeleteCourse()} disabled={deleteConfirmation.trim() !== selectedCourse?.name}>Eliminar definitivamente</Button></Group></Stack></Modal>
      <Modal opened={courseModal} onClose={() => setCourseModal(false)} title="Crear curso" centered><Stack><TextInput label="Nombre del curso" placeholder="Ej. Cálculo I" value={name} onChange={(event) => setName(event.currentTarget.value)} required /><TextInput label="Semestre" value={semester} onChange={(event) => setSemester(event.currentTarget.value)} required /><Text size="sm" c="dimmed">Se crearán tres cortes abiertos. Podés cerrar o reabrir cada corte manualmente cuando quieras.</Text><Group justify="flex-end"><Button variant="default" onClick={() => setCourseModal(false)}>Cancelar</Button><Button onClick={handleCreateCourse} disabled={!name.trim()}>Crear curso</Button></Group></Stack></Modal>
      <Modal opened={studentModal} onClose={() => setStudentModal(false)} title="Agregar estudiante" centered><Stack>{field("fullName", "Nombre completo")}{field("code", "Código")}{field("documentId", "Documento")}{field("institutionalEmail", "Correo institucional", "email")}{field("personalEmail", "Correo personal", "email")}<Group justify="flex-end"><Button variant="default" onClick={() => setStudentModal(false)}>Cancelar</Button><Button onClick={handleCreateStudent} disabled={Object.values(student).some((value) => !value.trim())}>Agregar</Button></Group></Stack></Modal>
      <Modal opened={templateModal} onClose={() => setTemplateModal(false)} title="Qué querés exportar" centered><Stack><Text size="sm" c="dimmed">Elegí las columnas de la plantilla y después el formato.</Text>{templateFieldOptions().map((column) => <Checkbox key={column.key} label={column.label} checked={templateColumns.includes(column.key)} onChange={(event) => toggleTemplateColumn(column.key, event.currentTarget.checked)} />)}<Text size="sm" c="dimmed">Formato</Text><Group><Button disabled={!templateColumns.length || exportSaving} onClick={() => void downloadGradeTemplate("csv")}>CSV</Button><Button variant="light" disabled={!templateColumns.length || exportSaving} onClick={() => void downloadGradeTemplate("xls")}>Excel (.xls)</Button></Group></Stack></Modal>
      <Modal opened={exportModal} onClose={() => setExportModal(false)} title={`Elegir columnas · Corte ${activePeriod?.number ?? ""}`} centered><Stack><Text size="sm" c="dimmed">Elegí qué información querés incluir en la imagen.</Text>{exportColumnOptions.map((column) => <Checkbox key={column.key} label={column.label} checked={exportColumns.includes(column.key)} onChange={(event) => { const checked = event.currentTarget.checked; setExportColumns((current) => { const safeCurrent = Array.isArray(current) ? current.filter((value): value is string => typeof value === "string") : []; return checked ? safeCurrent.includes(column.key) ? safeCurrent : [...safeCurrent, column.key] : safeCurrent.filter((key) => key !== column.key); }); }} />)}{exportError ? <Text size="sm" c="red">{exportError}</Text> : null}<Group justify="flex-end"><Button variant="default" onClick={() => setExportModal(false)}>Cancelar</Button><Button disabled={!hasExportSelection} loading={exportSaving} onClick={() => void exportPeriodImage()}>Descargar imagen</Button></Group></Stack></Modal>
      <Modal opened={checkModal} onClose={() => { if (checkState !== "checking") setCheckModal(false); }} title="Verificar notas en el Campus" centered size="xl">
        <Stack>
          {checkState === "idle" ? <><Text size="sm">NOTAZOD va a leer cada grupo del Campus y comparar, estudiante por estudiante, la nota de cada corte con la "Nota del corte" de NOTAZOD. Solo se revisan los cortes que tienen notas en NOTAZOD. No se escribe ni se guarda nada en el Campus.</Text><Text size="sm" c="dimmed">Si el Campus te pide iniciar sesión, hacelo en su ventana.</Text><Group justify="flex-end"><Button variant="default" onClick={() => setCheckModal(false)}>Cancelar</Button><Button color="teal" onClick={() => void runCheck()}>Verificar</Button></Group></> : null}
          {checkState === "checking" ? <Group wrap="nowrap"><Loader size="sm" /><Stack gap={2}><Text size="sm">Leyendo el Campus...</Text>{campusStatus ? <Text size="sm" c="dimmed">{campusStatus}</Text> : null}</Stack></Group> : null}
          {checkState === "error" ? <><Text c="red" size="sm" style={{ whiteSpace: "pre-wrap" }}>{checkError}</Text><Group justify="flex-end"><Button variant="default" onClick={() => setCheckModal(false)}>Cerrar</Button><Button onClick={() => void runCheck()}>Reintentar</Button></Group></> : null}
          {checkState === "done" ? (() => {
            const matched = checkGroups.filter((group) => group.status === "verified");
            const failed = checkGroups.filter((group) => group.status === "failed");
            const unmatched = checkGroups.length - matched.length - failed.length;
            const byCourse = [...new Set(matched.map((group) => group.course!))].map((course) => ({ course, rows: matched.filter((group) => group.course === course).flatMap((group) => group.rows) }));
            const pending = byCourse.reduce((sum, item) => sum + item.rows.filter((row) => row.state !== "uploaded").length, 0);
            return <>
              <Text fw={600} c={pending || failed.length ? "red" : "green"}>{pending || failed.length ? `Faltan ${pending} nota${pending === 1 ? "" : "s"} por subir o corregir${failed.length ? ` y ${failed.length} grupo${failed.length === 1 ? "" : "s"} no se pudo${failed.length === 1 ? "" : "ieron"} verificar` : ""}.` : "Todas las notas de NOTAZOD están subidas en el Campus."}</Text>
              {!byCourse.length ? <Text size="sm">Ningún grupo del Campus coincide con un curso de NOTAZOD.</Text> : null}
              {byCourse.map(({ course, rows }) => {
                const periods = [...new Set(rows.map((row) => row.period))].sort();
                const wrong = rows.filter((row) => row.state !== "uploaded");
                return <Card key={course} withBorder>
                  <Stack gap="xs">
                    <Group justify="space-between"><Text fw={600}>{course}</Text><Badge color={wrong.length ? "red" : "green"}>{wrong.length ? `${wrong.length} pendiente${wrong.length === 1 ? "" : "s"}` : "Todo subido"}</Badge></Group>
                    {periods.length ? <Group gap="xs">{periods.map((period) => { const inPeriod = rows.filter((row) => row.period === period); const ok = inPeriod.filter((row) => row.state === "uploaded").length; return <Badge key={period} variant="light" color={ok === inPeriod.length ? "green" : "red"}>Corte {period}: {ok}/{inPeriod.length} subidas</Badge>; })}</Group> : <Text size="sm" c="dimmed">Este curso todavía no tiene notas en NOTAZOD.</Text>}
                    {wrong.length ? <Table striped withTableBorder><Table.Thead><Table.Tr><Table.Th>Corte</Table.Th><Table.Th>Código</Table.Th><Table.Th>Estudiante</Table.Th><Table.Th>Campus</Table.Th><Table.Th>NOTAZOD</Table.Th><Table.Th>Estado</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{wrong.map((row) => <Table.Tr key={`${row.period}-${row.code}`}><Table.Td>{row.period}</Table.Td><Table.Td>{row.code}</Table.Td><Table.Td>{row.name}</Table.Td><Table.Td>{row.campus || "—"}</Table.Td><Table.Td>{row.notazod}</Table.Td><Table.Td>{row.state === "missing" ? <Badge color="red" variant="light">Falta</Badge> : <Badge color="orange" variant="light">Distinta</Badge>}</Table.Td></Table.Tr>)}</Table.Tbody></Table> : null}
                  </Stack>
                </Card>;
              })}
              {failed.map((group) => <Text key={group.key} size="sm" c="red">No se pudo verificar {group.key}: {group.reason}{group.missingCodes?.length ? ` (${group.missingCodes.join(", ")})` : ""}</Text>)}
              {unmatched ? <Text size="sm" c="dimmed">{unmatched} grupo{unmatched === 1 ? "" : "s"} del Campus sin curso en NOTAZOD.</Text> : null}
              <Group justify="flex-end"><Button variant="default" onClick={() => void runCheck()}>Verificar de nuevo</Button><Button onClick={() => setCheckModal(false)}>Cerrar</Button></Group>
            </>;
          })() : null}
        </Stack>
      </Modal>

      <Modal opened={syncModal} onClose={() => { if (syncState !== "reading" && syncState !== "applying") setSyncModal(false); }} title="Sincronizar cursos desde el Campus" centered size="xl">
        <Stack>
          {syncState === "idle" ? <><Text size="sm">NOTAZOD va a leer cada grupo de "Información estudiantes" del Campus. Los grupos que ya tenés como curso solo suman los estudiantes que falten; los demás se crean como cursos nuevos del semestre {currentSemester()}. Los cortes ya cerrados en el Campus se importan como "Nota del Campus" solo si en NOTAZOD ese corte todavía no tiene notas. También se actualizan el programa, horario y salón de cada grupo. No se borra ninguna nota.</Text><Text size="sm" c="dimmed">Primero vas a ver una vista previa. Si el Campus te pide iniciar sesión, hacelo en su ventana.</Text><Group justify="flex-end"><Button variant="default" onClick={() => setSyncModal(false)}>Cancelar</Button><Button color="green" onClick={() => void readCourseSync()}>Leer el Campus</Button></Group></> : null}
          {syncState === "reading" || syncState === "applying" ? <Group wrap="nowrap"><Loader size="sm" /><Stack gap={2}><Text size="sm">{syncState === "reading" ? "Leyendo el Campus..." : "Creando cursos y estudiantes..."}</Text>{syncState === "reading" && campusStatus ? <Text size="sm" c="dimmed">{campusStatus}</Text> : null}</Stack></Group> : null}
          {syncState === "error" ? <><Text c="red" size="sm" style={{ whiteSpace: "pre-wrap" }}>{syncError}</Text><Group justify="flex-end"><Button variant="default" onClick={() => setSyncModal(false)}>Cerrar</Button><Button onClick={() => void readCourseSync()}>Reintentar</Button></Group></> : null}
          {syncState === "preview" ? (() => {
            const pending = syncPlan.filter((action) => action.kind !== "conflict");
            const students = pending.reduce((sum, action) => sum + action.toAdd.length, 0);
            return <>
              {syncPlan.map((action) => <Card key={action.groupKeys.join("+")} withBorder><Stack gap="xs">
                <Group justify="space-between" wrap="nowrap"><Text fw={700} size="sm">{action.kind === "conflict" ? action.groupKeys[0] : action.courseName}</Text><Badge color={action.kind === "create" ? "blue" : action.kind === "conflict" ? "red" : action.toAdd.length || action.periodImports.length ? "green" : "gray"}>{action.kind === "create" ? "Curso nuevo" : action.kind === "conflict" ? "No se toca" : action.toAdd.length ? `Agregar ${action.toAdd.length}` : action.periodImports.length ? "Importar notas" : "Actualizar datos"}</Badge></Group>
                {action.kind !== "conflict" ? <Text size="xs" c="dimmed">Grupos del Campus: {action.campusGroups.map((group) => `${group.group} · ${group.program} · ${group.schedule} · ${group.room}`).join("; ")}</Text> : <Text size="sm" c="red">{action.reason}</Text>}
                {action.kind !== "conflict" && action.toAdd.length ? <Table striped withTableBorder><Table.Thead><Table.Tr><Table.Th>Código</Table.Th><Table.Th>Nombre</Table.Th><Table.Th>Documento</Table.Th><Table.Th>Correo institucional</Table.Th><Table.Th>Correo personal</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{action.toAdd.map((student) => <Table.Tr key={student.code}><Table.Td>{student.code}</Table.Td><Table.Td>{student.fullName}</Table.Td><Table.Td>{student.documentId}</Table.Td><Table.Td>{student.institutionalEmail}</Table.Td><Table.Td>{student.personalEmail}</Table.Td></Table.Tr>)}</Table.Tbody></Table> : null}
                {action.kind !== "conflict" && action.skipped.length ? <Text size="sm" c="orange">No se agregan: {action.skipped.map((item) => `${item.row.code || item.row.fullName} (${item.reason})`).join("; ")}</Text> : null}
                {action.kind !== "conflict" ? action.periodImports.map((item) => <Text key={item.period} size="sm" c="blue">Corte {item.period}: se importan {item.grades.length} notas del Campus como actividad "Nota del Campus" (Actividades 100%) y el corte queda cerrado.</Text>) : null}
                {action.kind !== "conflict" ? action.periodSkips.map((item) => <Text key={`${item.period}-${item.reason}`} size="sm" c="dimmed">{item.period ? `Corte ${item.period}: ` : ""}{item.reason}</Text>) : null}
                {action.kind === "add" && action.notInCampus.length ? <Text size="sm" c="orange">En NOTAZOD pero no en el Campus (no se borran): {action.notInCampus.join(", ")}</Text> : null}
              </Stack></Card>)}
              <Text size="sm">{pending.length ? `Se van a crear o completar ${pending.length} curso${pending.length === 1 ? "" : "s"} con ${students} estudiante${students === 1 ? "" : "s"}. Antes se guarda una copia de seguridad.` : "No hay nada para agregar: tus cursos ya están al día."}</Text>
              <Group justify="flex-end"><Button variant="default" onClick={() => setSyncModal(false)}>Cancelar</Button><Button color="green" disabled={!pending.length} onClick={() => void applySync()}>Sincronizar</Button></Group>
            </>;
          })() : null}
          {syncState === "done" ? <>{syncResults.map((result) => <Text key={result.courseName} size="sm" c={result.failed.length ? "orange" : undefined}>{result.courseName}: {result.created ? "curso creado, " : ""}{result.added} estudiante{result.added === 1 ? "" : "s"} agregado{result.added === 1 ? "" : "s"}{result.failed.length ? ` · no se pudieron agregar: ${result.failed.map((item) => item.code).join(", ")}` : ""}{result.imported.map((item) => ` · corte ${item.period}: ${item.grades} notas importadas y cerrado`).join("")}{result.importSkipped.map((item) => ` · ${item.period ? `corte ${item.period}: ` : ""}${item.reason}`).join("")}</Text>)}<Group justify="flex-end"><Button onClick={() => setSyncModal(false)}>Cerrar</Button></Group></> : null}
        </Stack>
      </Modal>
      <Modal opened={campusModal} onClose={() => { if (campusState !== "checking" && campusState !== "saving") setCampusModal(false); }} title={`Subir al Campus · ${selectedCourse?.name ?? ""}`} centered size="xl">
        <Stack>
          {campusState === "idle" ? <><Text size="sm">NOTAZOD va a abrir el Campus en una ventana propia, buscar los grupos de este curso y comparar cada estudiante por código. Primero vas a ver una vista previa: nada se guarda hasta que lo confirmes.</Text><Text size="sm" c="dimmed">Si el Campus te pide iniciar sesión, ingresá usuario, contraseña y código en esa ventana. NOTAZOD sigue solo cuando entrás.</Text><Group justify="flex-end"><Button variant="default" onClick={() => setCampusModal(false)}>Cancelar</Button><Button color="green" onClick={() => void runCampus(false)}>Verificar en el Campus</Button></Group></> : null}
          {campusState === "checking" || campusState === "saving" ? <Group wrap="nowrap"><Loader size="sm" /><Stack gap={2}><Text size="sm">{campusState === "checking" ? "Verificando en el Campus..." : "Guardando en el Campus..."}</Text>{campusStatus ? <Text size="sm" c="dimmed">{campusStatus}</Text> : null}</Stack></Group> : null}
          {campusState === "error" ? <><Text c="red" size="sm" style={{ whiteSpace: "pre-wrap" }}>{campusError}</Text><Group justify="flex-end"><Button variant="default" onClick={() => setCampusModal(false)}>Cerrar</Button><Button onClick={() => void runCampus(false)}>Reintentar verificación</Button></Group></> : null}
          {(campusState === "preview" || campusState === "done") && campusReport ? (() => {
            const done = campusState === "done";
            const scoped = campusReport.groups.filter((group) => group.inScope);
            const verified = scoped.filter((group) => group.status === "verified");
            const changes = verified.reduce((sum, group) => sum + group.rows.filter((row) => row.campus !== row.notazod).length, 0);
            const campusCodes = new Set(scoped.flatMap((group) => group.rows.map((row) => row.code)));
            const notInCampus = [...new Set(scoped.flatMap((group) => group.notInCampus ?? []))].filter((code) => !campusCodes.has(code));
            return <>
              {campusReport.stoppedWith ? <Text c="red" size="sm">Se detuvo: {campusReport.stoppedWith}</Text> : null}
              {!scoped.length ? <Text size="sm">Ningún grupo del Campus coincide con los estudiantes de este curso.</Text> : null}
              {scoped.map((group) => <Card key={group.key} withBorder><Stack gap="xs">
                <Group justify="space-between" wrap="nowrap"><Text fw={700} size="sm">{group.key}</Text>{done && group.status === "verified" ? <Badge color={group.saved ? "green" : "red"}>{group.saved ? "Guardado y confirmado" : "No confirmado"}</Badge> : <Badge color={group.status === "verified" ? "green" : "red"}>{group.status === "verified" ? "Verificado" : "No verificado"}</Badge>}</Group>
                <Text size="xs" c="dimmed">Columna abierta en el Campus: {group.openColumn ? `Nota ${group.openColumn}` : "ninguna"}{group.notazodPeriodClosed === false ? " · Atención: el corte sigue abierto en NOTAZOD" : ""}</Text>
                {group.reason ? <Text size="sm" c="red">{group.reason}</Text> : null}
                {group.missingCodes?.length ? <Text size="sm" c="red">Códigos que no están en NOTAZOD: {group.missingCodes.join(", ")}</Text> : null}
                {group.rows.length ? <Table striped withTableBorder><Table.Thead><Table.Tr><Table.Th>Código</Table.Th><Table.Th>Estudiante</Table.Th><Table.Th>{done ? "Antes" : "Campus"}</Table.Th><Table.Th>{done ? "Guardada" : "NOTAZOD"}</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{group.rows.map((row) => <Table.Tr key={row.code}><Table.Td>{row.code}</Table.Td><Table.Td>{row.name}</Table.Td><Table.Td>{row.campus}</Table.Td><Table.Td>{row.confirmed === false ? <Badge color="red">{row.notazod} sin confirmar</Badge> : row.campus !== row.notazod ? <Badge color="blue" variant="light">{row.notazod}</Badge> : row.notazod}</Table.Td></Table.Tr>)}</Table.Tbody></Table> : null}
              </Stack></Card>)}
              {notInCampus.length ? <Text size="sm" c="orange">Estudiantes de NOTAZOD que no aparecen en el Campus: {notInCampus.join(", ")}</Text> : null}
              {done ? <Group justify="flex-end"><Button onClick={() => setCampusModal(false)}>Cerrar</Button></Group> : <>
                <Text size="sm" c={campusReport.canSave ? undefined : "red"}>{campusReport.canSave ? `Se van a guardar ${changes} nota${changes === 1 ? "" : "s"} nueva${changes === 1 ? "" : "s"} o cambiada${changes === 1 ? "" : "s"} en ${verified.length} grupo${verified.length === 1 ? "" : "s"} del Campus.` : "No se puede guardar: hay grupos de este curso sin verificar."}</Text>
                <Group justify="flex-end"><Button variant="default" onClick={() => setCampusModal(false)}>Cancelar</Button><Button color="green" disabled={!campusReport.canSave} onClick={() => void runCampus(true)}>Guardar en el Campus</Button></Group>
              </>}
            </>;
          })() : null}
        </Stack>
      </Modal>
      <Modal opened={renameModal} onClose={() => { setRenameModal(false); setDeleteActivityConfirm(false); setDeleteActivityError(""); }} title="Editar actividad" centered><Stack>{deleteActivityConfirm ? <><Text c="red">Vas a eliminar <b>{renameItem?.name}</b> de este corte.</Text><Text size="sm">{renameItemGradeCount ? `Se borrarán también ${renameItemGradeCount} nota${renameItemGradeCount === 1 ? "" : "s"} registrada${renameItemGradeCount === 1 ? "" : "s"} en esta actividad.` : "Esta actividad no tiene notas registradas."} Antes de eliminar se guarda una copia de seguridad interna.</Text>{deleteActivityError ? <Text c="red" size="sm" role="alert">{deleteActivityError}</Text> : null}<Group justify="flex-end"><Button variant="default" onClick={() => { setDeleteActivityConfirm(false); setDeleteActivityError(""); }}>Volver</Button><Button color="red" onClick={() => void handleDeleteActivity()}>Eliminar actividad</Button></Group></> : <><TextInput label="Nombre" value={renameName} onChange={(event) => setRenameName(event.currentTarget.value)} autoFocus /><Group justify="space-between">{renameItem && !renameItem.isExam ? <Button variant="subtle" color="red" onClick={() => setDeleteActivityConfirm(true)}>Eliminar actividad</Button> : <div />}<Group><Button variant="default" onClick={() => setRenameModal(false)}>Cancelar</Button><Button onClick={() => void handleRenameActivity()} disabled={!renameName.trim()}>Guardar</Button></Group></Group></>}</Stack></Modal>
      <Modal opened={activityModal} onClose={() => setActivityModal(false)} title={`Agregar actividad · Corte ${activePeriod?.number ?? ""}`} centered><Stack><TextInput label="Nombre de la actividad" placeholder="Ej. Taller 2" value={activityName} onChange={(event) => setActivityName(event.currentTarget.value)} autoFocus required /><Group justify="flex-end"><Button variant="default" onClick={() => setActivityModal(false)}>Cancelar</Button><Button onClick={() => void handleCreateActivity()} disabled={!activityName.trim()}>Agregar</Button></Group></Stack></Modal>
      <Modal opened={splitModal} onClose={() => setSplitModal(false)} title={`Porcentajes · Corte ${activePeriod?.number ?? ""}`} centered><Stack><Text size="sm" c="dimmed">La suma debe ser exactamente 100%.</Text><NumberInput label="Actividades" suffix=" %" min={0} max={100} value={activityPercent} onChange={(value) => { const next = typeof value === "number" ? value : 0; setActivityPercent(next); setExamPercent(100 - next); }} /><NumberInput label={examLabel} suffix=" %" min={0} max={100} value={examPercent} onChange={(value) => { const next = typeof value === "number" ? value : 0; setExamPercent(next); setActivityPercent(100 - next); }} /><Text c={activityPercent + examPercent === 100 ? "green" : "red"}>Total: {activityPercent + examPercent}%</Text><Group justify="flex-end"><Button variant="default" onClick={() => setSplitModal(false)}>Cancelar</Button><Button onClick={() => void saveSplit()} disabled={activityPercent + examPercent !== 100}>Guardar</Button></Group></Stack></Modal>
      <Modal opened={groupManageModal} onClose={() => { setGroupManageModal(false); setRenameGroupTarget(null); setRenameGroupName(""); }} title={`Grupos · Corte ${activePeriod?.number ?? ""}`} centered>
        <Stack>
          {courseLocked ? <Text size="sm" c="dimmed">{SEMESTER_CLOSED_LABEL}. No se pueden crear, renombrar ni eliminar grupos.</Text> : activeState === "locked" ? <Text size="sm" c="dimmed">Este corte está cerrado. No se pueden crear, renombrar ni eliminar grupos.</Text> : null}
          <Group align="flex-end">
            <TextInput label="Nombre del grupo" placeholder="Ej. Grupo 1 (vacío = automático)" value={newGroupName} onChange={(event) => setNewGroupName(event.currentTarget.value)} disabled={periodReadOnly} />
            <Button onClick={() => void handleCreateGroup()} disabled={periodReadOnly}>Crear</Button>
          </Group>
          <Stack gap="xs">
            {groups.length ? groups.map((group) => (
              <Group key={group.id} justify="space-between">
                {renameGroupTarget?.id === group.id ? (
                  <Group>
                    <TextInput value={renameGroupName} onChange={(event) => setRenameGroupName(event.currentTarget.value)} autoFocus />
                    <Button size="xs" onClick={() => void handleRenameGroup()} disabled={!renameGroupName.trim()}>Guardar</Button>
                    <Button size="xs" variant="default" onClick={() => { setRenameGroupTarget(null); setRenameGroupName(""); }}>Cancelar</Button>
                  </Group>
                ) : (
                  <>
                    <Text>{group.name}</Text>
                    <Group gap="xs">
                      <Button size="xs" variant="default" onClick={() => openRenameGroup(group)} disabled={periodReadOnly}>Renombrar</Button>
                      <Button size="xs" color="red" variant="subtle" onClick={() => openDeleteGroupConfirm(group)} disabled={periodReadOnly}>Eliminar</Button>
                    </Group>
                  </>
                )}
              </Group>
            )) : <Text size="sm" c="dimmed">Todavía no hay grupos en este corte.</Text>}
          </Stack>
          <Group justify="flex-end"><Button variant="default" onClick={() => setGroupManageModal(false)}>Cerrar</Button></Group>
        </Stack>
      </Modal>
      <Modal opened={copyGroupsSourceModal} onClose={closeCopyGroupsModal} title="Copiar grupos desde otro corte" centered>
        <Stack>
          <Select label="Corte de origen" placeholder="Elegí un corte" data={periods.filter((period) => period.id !== activePeriod?.id).map((period) => ({ value: period.id, label: `Corte ${period.number}` }))} value={copyGroupsSourceId} onChange={(value) => { setCopyGroupsSourceId(value); setCopyGroupsError(""); }} />
          {copyGroupsError ? <Text size="sm" c="red">{copyGroupsError}</Text> : null}
          <Group justify="flex-end">
            <Button variant="default" onClick={closeCopyGroupsModal}>Cancelar</Button>
            <Button onClick={requestCopyGroups} disabled={!copyGroupsSourceId}>Copiar grupos</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={copyGroupsConfirm} onClose={() => setCopyGroupsConfirm(false)} title="Reemplazar grupos del corte" centered>
        <Stack>
          <Text size="sm">Este corte ya tiene grupos. Copiar desde otro corte reemplaza la organización actual (grupos y asignaciones). Esta acción no se puede deshacer.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCopyGroupsConfirm(false)}>Cancelar</Button>
            <Button color="red" onClick={() => void handleCopyGroups()}>Reemplazar</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={!!deleteGroupTarget} onClose={() => setDeleteGroupTarget(null)} title="Eliminar grupo" centered>
        <Stack>
          <Text size="sm">¿Seguro que querés eliminar el grupo "{deleteGroupTarget?.name}"? Esta acción no se puede deshacer.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteGroupTarget(null)}>Cancelar</Button>
            <Button color="red" onClick={() => { if (deleteGroupTarget) { void handleDeleteGroup(deleteGroupTarget.id); } setDeleteGroupTarget(null); }}>Eliminar</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={groupGradeModal} onClose={() => setGroupGradeModal(false)} title="Calificar grupo" centered>
        <Stack>
          {courseLocked ? <Text size="sm" c="dimmed">{SEMESTER_CLOSED_LABEL}. No se pueden calificar grupos.</Text> : activeState === "locked" ? <Text size="sm" c="dimmed">Este corte está cerrado. No se pueden calificar grupos.</Text> : null}
          <Select label="Grupo" placeholder="Elegí un grupo" data={groups.map((group) => ({ value: group.id, label: group.name }))} value={groupGradeGroupId} onChange={(value) => { setGroupGradeGroupId(value); setGroupGradeError(""); }} disabled={periodReadOnly} />
          <Select label="Actividad" placeholder="Elegí una actividad" data={gradeItems.map((item) => ({ value: item.id, label: item.name }))} value={groupGradeItemId} onChange={(value) => { setGroupGradeItemId(value); setGroupGradeError(""); }} disabled={periodReadOnly} />
          <TextInput label="Nota (0,0 a 5,0)" value={groupGradeValue} error={groupGradeError} inputMode="decimal" onChange={(event) => { setGroupGradeValue(event.currentTarget.value); setGroupGradeError(""); }} disabled={periodReadOnly} />
          <Text size="xs" c="dimmed">Dejar la nota vacía la marca como pendiente para todos los integrantes del grupo.</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setGroupGradeModal(false)}>Cancelar</Button>
            <Button onClick={() => void handleSaveGroupGrade()} disabled={periodReadOnly}>Guardar</Button>
          </Group>
        </Stack>
      </Modal>
      <Modal opened={gradeModal} onClose={() => setGradeModal(false)} title={gradeItem ? `Calificar · ${gradeItem.name}` : "Calificar"} centered size="560px" onKeyDown={(event) => { const key = event.key.toLowerCase(); if (key === "enter") { event.preventDefault(); if (event.ctrlKey) { void clearGrade(event.shiftKey ? -1 : 1); } else { void commitGrade(event.shiftKey ? -1 : 1); } return; } if (key === "escape") { event.preventDefault(); setGradeModal(false); return; } if (key === "l") { event.preventDefault(); void commitGrade(1); return; } if (key === "h") { event.preventDefault(); void commitGrade(-1); return; } if (key === "z" && event.ctrlKey) { event.preventDefault(); void undoGrade(); return; } }}><Stack><Text c="dimmed">{(() => { const indexes = gradeItem ? gradeableStudentIndexes(gradeItem.id) : []; const position = indexes.indexOf(gradeIndex); return position >= 0 ? `Por calificar ${position + 1} de ${indexes.length}` : "Editando estudiante"; })()}</Text><Title order={3}>{students[gradeIndex]?.fullName}</Title><Text size="sm" c="dimmed">Código {students[gradeIndex]?.code}</Text><TextInput ref={gradeInputRef} label="Nota (0,0 a 5,0)" value={gradeValue} error={gradeError} autoFocus inputMode="decimal" onChange={(event) => { setGradeValue(event.currentTarget.value); setGradeError(""); }} /><Group justify="space-between" wrap="nowrap"><Button variant="default" onClick={() => void commitGrade(-1)} disabled={gradeIndex === 0}>Anterior <span className="shortcut">Shift+Enter · H</span></Button><Button variant="light" color="gray" onClick={() => void clearGrade(1)}>Quitar nota <span className="shortcut">Ctrl+Enter</span></Button><Button onClick={() => void commitGrade(1)}>Siguiente <span className="shortcut">Enter · L</span></Button></Group><Group justify="space-between"><Button variant="subtle" onClick={openGradeHistory} disabled={!gradeHistory.length}>Historial</Button><Button variant="subtle" color="orange" onClick={() => void undoGrade()} disabled={periodReadOnly || !gradeHistory.some((entry) => !entry.undone)}>Deshacer <span className="shortcut">Ctrl+Z</span></Button></Group></Stack></Modal>
      {/* S9: only Cancelar leaves the roll call, so leaving always asks before discarding what was marked. */}
      <Modal opened={rollCallModal} onClose={() => setRollCallModal(false)} title="Tomar asistencia" centered size="var(--layout-homeMaxWidth)" withCloseButton={false} closeOnEscape={false} closeOnClickOutside={false}>
        {selectedCourse ? (
          <RollCallForm
            courseId={selectedCourse.id}
            schedules={(selectedCourse.campusGroups ?? []).map((group) => group.schedule)}
            students={students}
            onLockError={lockRejection}
            onCancel={() => setRollCallModal(false)}
            onSaved={(session) => { setRollCallModal(false); setAttendanceFocus(session.id); setAttendanceReload((value) => value + 1); setViewMode("attendance"); }}
          />
        ) : null}
      </Modal>
      <Modal opened={gradeHistoryModal} onClose={() => setGradeHistoryModal(false)} title={gradeItem ? `Historial · ${students[gradeIndex]?.fullName} · ${gradeItem.name}` : "Historial"} centered>
        <Stack>
          {gradeHistory.length ? gradeHistory.map((entry) => (
            <Group key={entry.id} justify="space-between" wrap="nowrap">
              <Stack gap={0}>
                <Text size="sm">{entry.action === "save" ? "Nota guardada" : "Nota eliminada"}{entry.undone ? " · Deshecho" : ""}</Text>
                <Text size="xs" c="dimmed">{formatHistoryState(entry.previousValue, entry.previousPending)} → {formatHistoryState(entry.newValue, entry.newPending)}</Text>
              </Stack>
              <Text size="xs" c="dimmed">{new Date(entry.createdAt).toLocaleString()}</Text>
            </Group>
          )) : <Text size="sm" c="dimmed">Sin historial para este estudiante y actividad.</Text>}
          <Group justify="flex-end"><Button variant="default" onClick={() => setGradeHistoryModal(false)}>Cerrar</Button></Group>
        </Stack>
      </Modal>
      {exportNotice ? (
        <Portal>
          <div className="export-notice" role={exportNotice.type === "success" ? "status" : "alert"} aria-live={exportNotice.type === "success" ? "polite" : "assertive"}>
            <Notification key={exportNotice.id} color={exportNotice.type === "success" ? "green" : "red"} title={exportNotice.type === "success" ? "Exportación guardada" : "Exportación fallida"} withBorder closeButtonProps={{ "aria-label": "Cerrar notificación" }} onClose={() => setExportNotice(null)}>
              {exportNotice.text}
            </Notification>
          </div>
        </Portal>
      ) : null}
    </AppShell>
  );
}

// Attendance (odd/tasks/attendance.md, design/asistencia/01-pestana-sesiones.html).
const hourStateLabels: Record<AttendanceState, string> = { present: "presente", absent: "falta", justified: "justificada" };
const hourStateMarks: Record<AttendanceState, string> = { present: "✓", absent: "F", justified: "J" };

function errorDetail(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

function HourMarks({ states }: { states: AttendanceState[] }) {
  return (
    <span className="attendance-hours">
      {states.map((state, index) => <span key={index} className="attendance-hour" data-state={state} title={`Hora ${index + 1}: ${hourStateLabels[state]}`}>{hourStateMarks[state]}</span>)}
    </span>
  );
}

// S9 (design/tomar-asistencia/03-uno-por-uno-sin-revision.html): one big card per student (Vino, No vino, Llegó tarde,
// Otra combinación) and a live list instead of a review step. S1, S2: everyone starts present, anyone not called is saved present.
function RollCallForm({ courseId, schedules, students, onLockError, onCancel, onSaved }: { courseId: string; schedules: string[]; students: Student[]; onLockError: (cause: unknown) => string | null; onCancel: () => void; onSaved: (session: AttendanceSession) => void }) {
  const [defaults] = useState(() => rollCallDefaults(schedules, new Date()));
  const [date, setDate] = useState(defaults.date);
  const [startTime, setStartTime] = useState(defaults.startTime);
  const [hours, setHours] = useState(defaults.hours);
  // Until the teacher edits the start or the hours, they follow the Campus schedule of the chosen date.
  const [timingEdited, setTimingEdited] = useState(false);
  const [editingTiming, setEditingTiming] = useState(false);
  // Only students already called have states; the others count and are saved as present.
  const [called, setCalled] = useState<Record<string, AttendanceState[]>>({});
  const [step, setStep] = useState(0);
  const [last, setLast] = useState<number | null>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [focusCard, setFocusCard] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const yesRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const rosterRef = useRef<HTMLOListElement>(null);
  const marks: RollCallMarks = students.map((student) => called[student.id] ?? null);
  const rows = rollCallRows(marks, hours);
  const calledCount = marks.filter(Boolean).length;
  const current = students[step];
  const currentMarks = marks[step] ?? null;
  const campusTiming = defaultSessionTiming(schedules, date);

  // After a choice or a jump the card's first action gets the focus; the list keeps the current student in view.
  useEffect(() => {
    if (focusCard) (yesRef.current ?? doneRef.current)?.focus();
  }, [focusCard]);
  useEffect(() => {
    rosterRef.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [step]);

  function changeDate(value: string) {
    if (!value) return;
    setDate(value);
    if (timingEdited) return;
    const timing = defaultSessionTiming(schedules, value);
    setStartTime(timing.startTime ?? defaults.startTime);
    resize(timing.hours);
  }

  function changeStartTime(value: string) {
    if (!value) return;
    setTimingEdited(true);
    setStartTime(value);
  }

  function changeHours(value: string | number) {
    const next = typeof value === "number" ? value : Number(value);
    if (!isValidSessionHours(next)) return;
    setTimingEdited(true);
    resize(next);
  }

  function resize(next: number) {
    setHours(next);
    setCalled((current) => Object.fromEntries(Object.entries(current).map(([studentId, studentStates]) => [studentId, resizeStates(studentStates, next)])));
  }

  // Marks the current student and moves on to the first student not called yet.
  function record(states: AttendanceState[]) {
    if (!current) return;
    const next = { ...called, [current.id]: states };
    setCalled(next);
    setLast(step);
    setStep(nextToCall(students.map((student) => next[student.id] ?? null)));
    setOtherOpen(false);
    setAnnouncement(`${current.fullName}: ${describeRollCallMark(states, startTime).text}.`);
    setFocusCard((value) => value + 1);
  }

  function openStudent(index: number) {
    setStep(index);
    setOtherOpen(false);
    setFocusCard((value) => value + 1);
  }

  function toggleCurrentHour(index: number) {
    if (current) setCalled((all) => ({ ...all, [current.id]: toggleHour(rows[step], index) }));
  }

  function isCurrentChoice(choice: RollCallChoice) {
    return !!currentMarks && currentMarks.join() === choiceStates(choice, hours).join();
  }

  function onKey(event: React.KeyboardEvent) {
    if (!current) return;
    const action = rollCallKeyAction({ key: event.key, targetTag: (event.target as HTMLElement).tagName, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, shiftKey: event.shiftKey, repeat: event.repeat }, hours);
    if (!action || (action.kind === "back" && step === 0)) return;
    event.preventDefault();
    if (action.kind === "back") openStudent(step - 1);
    else record(choiceStates(action, hours));
  }

  function cancel() {
    if (calledCount) setConfirmCancel(true);
    else onCancel();
  }

  async function save() {
    setSaving(true);
    setSaveError("");
    const absences = Object.fromEntries(students.flatMap((student) => {
      const absentHours = (called[student.id] ?? []).flatMap((state, index) => state === "absent" ? [index + 1] : []);
      return absentHours.length ? [[student.id, absentHours]] : [];
    }));
    try {
      onSaved(await createAttendanceSession(courseId, { date, startTime, hours }, absences));
    } catch (cause) {
      setSaveError(onLockError(cause) ?? `No se pudo guardar la asistencia. No se guardó nada. Detalle: ${errorDetail(cause)}`);
      setSaving(false);
    }
  }

  const withAbsences = rows.filter((states) => states.includes("absent")).length;
  const previous = last !== null && last !== step ? marks[last] : null;
  return (
    <Stack gap="md" onKeyDown={onKey}>
      <section className="roll-session" aria-label="Datos de la clase">
        <div className="roll-session-line">
          <Icon name="calendar" />
          <Text size="sm" fw={700}>{rollCallTimingLabel(date, startTime, hours)}</Text>
          <Text size="xs" c="dimmed">· {timingEdited ? "cambiado a mano" : campusTiming.startTime ? "según tu horario de Campus" : `sin horario de Campus ese día: ${DEFAULT_SESSION_HOURS} horas por defecto`}</Text>
          <Button variant="subtle" size="compact-sm" ml="auto" aria-expanded={editingTiming} onClick={() => setEditingTiming((open) => !open)}>{editingTiming ? "Listo" : "Cambiar fecha u horas"}</Button>
        </div>
        {editingTiming ? (
          <Group gap="md" align="flex-end" mt="sm">
            <TextInput label="Fecha" type="date" value={date} onChange={(event) => changeDate(event.currentTarget.value)} required autoFocus />
            <TextInput label="Hora de inicio" type="time" value={startTime} onChange={(event) => changeStartTime(event.currentTarget.value)} required />
            <NumberInput label={`Horas de clase (${MIN_SESSION_HOURS} a ${MAX_SESSION_HOURS})`} min={MIN_SESSION_HOURS} max={MAX_SESSION_HOURS} allowDecimal={false} clampBehavior="strict" value={hours} onChange={changeHours} w={150} />
          </Group>
        ) : null}
      </section>
      <div className="roll-work">
        <nav className="roll-roster" aria-labelledby="roll-roster-title">
          <div className="roll-roster-head"><b id="roll-roster-title">Lista</b><Text size="xs" c="dimmed">tocá un nombre para cambiarlo</Text></div>
          <ol ref={rosterRef}>
            {students.map((student, index) => {
              const description = describeRollCallMark(marks[index], startTime);
              return (
                <li key={student.id}>
                  <button type="button" className="roll-roster-row" aria-current={index === step ? "step" : undefined} aria-label={`${index + 1}. ${student.fullName}: ${description.text}`} onClick={() => openStudent(index)}>
                    <span className="roll-roster-number">{index + 1}</span>
                    <span className="roll-roster-name">{student.fullName}</span>
                    <span className="roll-roster-mark" data-tone={description.tone}>{description.mark}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
        <section className="roll-stage" aria-label="Estudiante actual">
          {current ? (
            <div className="roll-card">
              <div>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">Estudiante <b>{step + 1}</b> de {students.length}</Text>
                  <Text size="xs" c="dimmed">{calledCount} pasados</Text>
                </Group>
                <Progress value={(calledCount / students.length) * 100} size="xs" mt={4} aria-label="Avance de la lista" />
              </div>
              <div>
                <h2 className="roll-card-name">{current.fullName}</h2>
                <Text c="dimmed">Código {current.code}</Text>
                {currentMarks ? <Text size="xs" mt={4}>Marcado ahora: <b>{describeRollCallMark(currentMarks, startTime).text}</b></Text> : null}
              </div>
              <div className="roll-choices">
                <button ref={yesRef} type="button" className="roll-choice" data-tone="present" data-autofocus aria-pressed={isCurrentChoice({ kind: "present" })} onClick={() => record(choiceStates({ kind: "present" }, hours))}><Icon name="check" size={20} />Vino <kbd className="roll-kbd">V</kbd></button>
                <button type="button" className="roll-choice" data-tone="absent" aria-pressed={isCurrentChoice({ kind: "absent" })} onClick={() => record(choiceStates({ kind: "absent" }, hours))}><Icon name="close" size={20} />No vino <kbd className="roll-kbd">N</kbd></button>
              </div>
              {hours > 1 ? (
                <div className="roll-partial">
                  <Text size="sm" c="dimmed" id="roll-late-label">Llegó tarde, a las</Text>
                  <div className="roll-late-group" role="group" aria-labelledby="roll-late-label">
                    {Array.from({ length: hours - 1 }, (_, index) => {
                      const choice: RollCallChoice = { kind: "late", arrivalHour: index + 2 };
                      return <button key={index} type="button" className="roll-late" aria-pressed={isCurrentChoice(choice)} onClick={() => record(choiceStates(choice, hours))}>{hourStartLabel(startTime, index + 1)} <kbd className="roll-kbd">{index + 2}</kbd></button>;
                    })}
                  </div>
                  {/* S9a: left at that hour — the hours before it present, from it onwards absent; no shortcut (digits are Llegó tarde). */}
                  <Text size="sm" c="dimmed" id="roll-left-label">Se fue a las</Text>
                  <div className="roll-late-group" role="group" aria-labelledby="roll-left-label">
                    {Array.from({ length: hours - 1 }, (_, index) => {
                      const choice: RollCallChoice = { kind: "left", leftHour: index + 2 };
                      return <button key={index} type="button" className="roll-late" aria-pressed={isCurrentChoice(choice)} onClick={() => record(choiceStates(choice, hours))}>{hourStartLabel(startTime, index + 1)}</button>;
                    })}
                  </div>
                </div>
              ) : null}
              <div>
                <Button variant="subtle" size="compact-sm" aria-expanded={otherOpen} onClick={() => setOtherOpen((open) => !open)}>Otra combinación (se fue antes, salió una hora…)</Button>
                {otherOpen ? (
                  <div className="roll-other" role="group" aria-label={`Horas de ${current.fullName}`}>
                    {rows[step].map((state, index) => (
                      <button key={index} type="button" className="roll-hour" data-state={state} aria-pressed={state === "absent"} aria-label={`${hourStartLabel(startTime, index)}: ${hourStateLabels[state]}`} onClick={() => toggleCurrentHour(index)}>{hourStartLabel(startTime, index)} <b>{hourStateMarks[state]}</b></button>
                    ))}
                    <Button size="compact-sm" onClick={() => record(rows[step])}>Listo, siguiente</Button>
                  </div>
                ) : null}
              </div>
              <div className="roll-card-nav">
                <Button variant="default" size="compact-sm" leftSection={<Icon name="chevronLeft" />} disabled={step === 0} onClick={() => openStudent(step - 1)}>Anterior <kbd className="roll-kbd">←</kbd></Button>
                <Text size="xs" c="dimmed">Teclas: <kbd className="roll-kbd">V</kbd> vino · <kbd className="roll-kbd">N</kbd> no vino{hours > 1 ? <> · <kbd className="roll-kbd">2</kbd>–<kbd className="roll-kbd">{hours}</kbd> llegó en esa hora</> : null}</Text>
              </div>
            </div>
          ) : (
            <div className="roll-card roll-done">
              <h2 ref={doneRef} tabIndex={-1} className="roll-card-name">Pasaste lista a los {students.length}</h2>
              <Text c="dimmed" size="sm">{withAbsences ? `${withAbsences} ${withAbsences === 1 ? "estudiante tiene" : "estudiantes tienen"} faltas.` : "Vinieron todos."} Si algo quedó mal, tocá el nombre en la lista. Si no, guardá.</Text>
              <Button variant="default" leftSection={<Icon name="chevronLeft" />} onClick={() => openStudent(students.length - 1)}>Volver al último</Button>
            </div>
          )}
          {last !== null && previous ? (
            <Text size="xs" c="dimmed" ta="center" mt="sm">Anterior: <b>{students[last].fullName}</b> — {describeRollCallMark(previous, startTime).text} · <Button variant="subtle" size="compact-xs" onClick={() => openStudent(last)}>Cambiar</Button></Text>
          ) : null}
        </section>
      </div>
      {saveError ? <Text c="red" size="sm" role="alert">{saveError}</Text> : null}
      <div className="roll-savebar">
        <div>
          <Text size="md" role="status">{rollCallSummary(rows)}</Text>
          <Text size="xs" c="dimmed">{rollCallPendingLabel(marks)}</Text>
        </div>
        <Group gap="xs" ml="auto">
          {confirmCancel ? (
            <>
              <Text size="sm">¿Salir sin guardar? Se pierde lo marcado a {calledCount} {calledCount === 1 ? "estudiante" : "estudiantes"}.</Text>
              <Button variant="default" autoFocus onClick={() => setConfirmCancel(false)}>Seguir tomando lista</Button>
              <Button variant="default" onClick={onCancel}>Salir sin guardar</Button>
            </>
          ) : <Button variant="default" onClick={cancel}>Cancelar</Button>}
          <Button size="md" leftSection={<Icon name="check" />} loading={saving} onClick={() => void save()}>Guardar asistencia</Button>
        </Group>
      </div>
      <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
    </Stack>
  );
}

// S6: sessions newest first on the left, the selected session's hours per student on the right.
function AttendanceView({ courseId, students, reload, focusSessionId, locked, onLockError }: { courseId: string; students: Student[]; reload: number; focusSessionId: string | null; locked: boolean; onLockError: (cause: unknown) => string | null }) {
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [totals, setTotals] = useState<AttendanceTotal[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [marks, setMarks] = useState<AttendanceMark[]>([]);
  const [loadError, setLoadError] = useState("");
  const [correction, setCorrection] = useState<{ student: Student; states: AttendanceState[] } | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let current = true;
    Promise.all([listAttendanceSessions(courseId), courseAttendanceTotals(courseId)])
      .then(([courseSessions, courseTotals]) => {
        if (!current) return;
        setSessions(courseSessions);
        setTotals(courseTotals);
        setLoadError("");
        setSelectedId((selected) => [focusSessionId, selected].find((id) => id && courseSessions.some((session) => session.id === id)) ?? courseSessions[0]?.id ?? null);
      })
      .catch((cause) => { if (current) setLoadError(`No se pudo cargar la asistencia. Detalle: ${errorDetail(cause)}`); });
    return () => { current = false; };
  }, [courseId, reload, focusSessionId, refresh]);

  useEffect(() => {
    if (!selectedId) { setMarks([]); return; }
    let current = true;
    listAttendanceMarks(selectedId)
      .then((sessionMarks) => { if (current) setMarks(sessionMarks); })
      .catch((cause) => { if (current) setLoadError(`No se pudo cargar la asistencia. Detalle: ${errorDetail(cause)}`); });
    return () => { current = false; };
  }, [selectedId, refresh]);

  const selected = sessions.find((session) => session.id === selectedId) ?? null;
  const recordedHours = sessions.reduce((total, session) => total + session.hours, 0);
  const statesFor = (studentId: string) => marks.filter((mark) => mark.studentId === studentId).map((mark) => mark.state);

  if (loadError) return <Card withBorder><Text c="red" role="alert">{loadError}</Text></Card>;
  if (!sessions.length) {
    return <Card withBorder><Text c="dimmed">Todavía no tomaste asistencia en este curso. Usá <b>Tomar asistencia</b> para registrar la primera clase.</Text></Card>;
  }
  return (
    <div>
      <p className="attendance-count"><Icon name="calendar" />{sessions.length} {sessions.length === 1 ? "clase" : "clases"} · {recordedHours} {recordedHours === 1 ? "hora registrada" : "horas registradas"}</p>
      <div className="attendance-split">
        <nav className="attendance-sessions" aria-label="Fechas de asistencia">
          {sessions.map((session) => (
            <button key={session.id} type="button" aria-pressed={session.id === selectedId} onClick={() => setSelectedId(session.id)}>
              <span><b>{formatSessionDate(session.date)}</b><small>{session.startTime} · {session.hours} {session.hours === 1 ? "hora" : "horas"}</small></span>
              <span className="attendance-pill" data-tone={session.absentStudents ? "failing" : "passing"}>{sessionLabel(session.absentStudents)}</span>
            </button>
          ))}
        </nav>
        <Table.ScrollContainer minWidth={560}>
          <Table className="grade-table attendance-table" withTableBorder aria-label={selected ? `Asistencia del ${formatSessionDate(selected.date)}` : undefined}>
            <Table.Thead><Table.Tr><Table.Th>Estudiante</Table.Th><Table.Th>Horas de esta clase</Table.Th><Table.Th>Faltas de esta clase</Table.Th><Table.Th>Total del curso</Table.Th><Table.Th /></Table.Tr></Table.Thead>
            <Table.Tbody>
              {students.map((student) => {
                const states = statesFor(student.id);
                const counts = stateCounts(states);
                const total = totals.find((item) => item.studentId === student.id);
                return (
                  <Table.Tr key={student.id}>
                    <Table.Td className="attendance-student"><b>{student.fullName}</b><small>{student.code}</small></Table.Td>
                    <Table.Td>{states.length ? <HourMarks states={states} /> : <Text c="dimmed" span title="No estaba en el curso cuando se tomó esta lista">—</Text>}</Table.Td>
                    <Table.Td>{counts.absent ? <span className="attendance-pill" data-tone="failing">{counts.absent}</span> : counts.justified ? <span className="attendance-pill" data-tone="locked">Justificada</span> : <Text c="dimmed" span>—</Text>}</Table.Td>
                    <Table.Td className="attendance-total" title={total ? `Faltas en el curso: ${courseTotalLabel(total.absentHours, total.recordedHours)}` : "Sin horas registradas"}>{total ? <>{total.absentHours} <Text c="dimmed" size="xs" span>/ {total.recordedHours} h</Text></> : <Text c="dimmed" span>—</Text>}</Table.Td>
                    <Table.Td><LockHint locked={locked}><Button variant="subtle" size="compact-sm" disabled={!states.length || locked} aria-label={`Corregir asistencia de ${student.fullName}`} onClick={() => setCorrection({ student, states })}>Corregir</Button></LockHint></Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </div>
      <p className="attendance-legend">
        <span className="attendance-hour" data-state="present">✓</span>Presente
        <span className="attendance-hour" data-state="absent">F</span>Falta (cuenta por hora)
      </p>
      <Modal opened={!!correction} onClose={() => setCorrection(null)} title="Corregir falta" centered size="560px">
        {correction && selected ? <CorrectionForm session={selected} student={correction.student} states={correction.states} onLockError={onLockError} onCancel={() => setCorrection(null)} onSaved={() => { setCorrection(null); setRefresh((value) => value + 1); }} /> : null}
      </Modal>
    </div>
  );
}

// S8: tap each hour (with its real time) ✓/F and see Antes → Ahora; saved as one "edit" correction.
function CorrectionForm({ session, student, states, onLockError, onCancel, onSaved }: { session: AttendanceSession; student: Student; states: AttendanceState[]; onLockError: (cause: unknown) => string | null; onCancel: () => void; onSaved: () => void }) {
  const [edited, setEdited] = useState<AttendanceState[]>(states);
  const [history, setHistory] = useState<AttendanceHistoryEntry[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    let current = true;
    listAttendanceHistory(session.id, student.id)
      .then((entries) => { if (current) setHistory(entries); })
      .catch((cause) => { if (current) { setHistory([]); setSaveError(`No se pudo cargar el historial. Detalle: ${errorDetail(cause)}`); } });
    return () => { current = false; };
  }, [session.id, student.id]);

  const changed = edited.some((state, index) => state !== states[index]);

  async function save() {
    setSaving(true);
    setSaveError("");
    try {
      await correctAttendance(session.id, student.id, { action: "edit", states: edited });
      onSaved();
    } catch (cause) {
      setSaveError(onLockError(cause) ?? `No se pudo guardar la corrección. No se cambió nada. Detalle: ${errorDetail(cause)}`);
      setSaving(false);
    }
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between" align="baseline" gap="xs">
        <Text fw={700}>{student.fullName}</Text>
        <Text c="dimmed" size="sm">{formatSessionDate(session.date)} · {session.hours} {session.hours === 1 ? "hora" : "horas"}{hourRangeLabel(session.startTime, 0) ? ` · desde ${session.startTime}` : ""}</Text>
      </Group>
      <div className="correction-hours" role="group" aria-label="Horas de la clase">
        {edited.map((state, index) => (
          <div key={index} className="correction-hour">
            <button type="button" className="correction-hour-button" data-state={state} data-changed={state !== states[index] || undefined} aria-label={`Hora ${index + 1}: ${hourStateLabels[state]}. Tocá para cambiarla.`} onClick={() => setEdited((current) => toggleCorrectionHour(current, index))}>{hourStateMarks[state]}</button>
            <small>Hora {index + 1}{hourRangeLabel(session.startTime, index) ? <><br />{hourRangeLabel(session.startTime, index)}</> : null}</small>
          </div>
        ))}
      </div>
      <Text ta="center" c="dimmed" size="sm">Tocá cada hora para cambiarla: <b>✓</b> vino · <b>F</b> no vino</Text>
      <div className="correction-compare" aria-live="polite">
        <div><span className="correction-compare-label">Antes</span><HourMarks states={states} /></div>
        <span className="correction-compare-arrow" aria-hidden="true">→</span>
        <div><span className="correction-compare-label">Ahora</span><HourMarks states={edited} /></div>
      </div>
      <Text ta="center" size="sm">Faltas en esta clase: <b>{stateCounts(states).absent}</b> → <b>{stateCounts(edited).absent}</b></Text>
      <p className="sidebar-label attendance-history-label"><Icon name="history" />Historial</p>
      <ul className="attendance-history">
        {history === null ? <li>Cargando…</li> : history.length ? history.map((entry) => (
          <li key={entry.id}>{new Date(entry.changedAt).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {describeHistoryEntry(entry)}</li>
        )) : <li>Sin cambios desde que se tomó la lista.</li>}
      </ul>
      {saveError ? <Text c="red" size="sm" role="alert">{saveError}</Text> : null}
      <Group justify="flex-end" gap="xs">
        <Button variant="default" onClick={onCancel}>Cancelar</Button>
        <Button loading={saving} disabled={!changed} onClick={() => void save()}>Guardar corrección</Button>
      </Group>
    </Stack>
  );
}

export default App;
