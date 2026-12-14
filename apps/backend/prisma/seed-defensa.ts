/**
 * Datos de demostración para la defensa: Tecnicatura Universitaria en Programación (TUP) con
 * 16 alumnos de tres cohortes, historial completo y un cuatrimestre en curso.
 *
 * Uso: pnpm --filter backend db:seed:defensa
 *
 * - Las fechas son RELATIVAS AL DÍA EN QUE SE CORRE: siempre deja un cuatrimestre en curso,
 *   la inscripción a cursadas del próximo abierta y un turno de examen abierto. Correrlo
 *   cerca de la defensa (un día o dos antes).
 * - Convive con seed-frgp y seed-speech. Orden: db:seed:frgp → db:seed:speech → db:seed:defensa
 *   (seed-speech no corre si ya existe el 1° cuatrimestre 2027, que este seed crea si falta).
 * - Re-ejecutable: primero borra solo lo suyo (sus 16 alumnos, sus comisiones "_D…" y sus turnos
 *   "Turno de …" / "Mesas de …"). El plan, las materias, las correlatividades y los docentes se
 *   conservan y se reutilizan.
 * - Los períodos que ya existen conservan sus fechas: solo se amplían para que el cuatrimestre
 *   actual siga en curso y la inscripción del próximo esté abierta hoy.
 * - Condiciones de cursada calculadas con la misma regla que la app (computeCourseCondition):
 *   asistencia ≥ 75 %, parciales (o recuperatorio) ≥ 6 para regularizar y ≥ 8 para promocionar.
 *
 * Alumna para la demo: Martina Acosta, DNI 41000001 / Alumno123! (ver DEMO_* más abajo).
 * Resto de alumnos: DNI 41000002 a 41000016 / Alumno123!. Docentes: DNI 90xxxxxx / Docente123!.
 */
import bcrypt from "bcrypt";
import { prisma } from "../src/lib/prisma.js";
import { ATTENDANCE_STATUS, attendanceSummary } from "../src/lib/attendance.js";
import { computeCourseCondition } from "../src/lib/courseCondition.js";
import { timeFromString } from "../src/lib/schedule.js";
import {
  ASSIGNMENT_ROLE,
  CORRELATIVITY_TYPE,
  ENROLLMENT_STATUS,
  EXAM_CALL_STATUS,
  EXAM_STATUS,
  FINAL_EXAM_PASSING_GRADE,
  OFFERING_STATUS,
} from "../src/types/academic.js";
import { TUP } from "./data/frgp/tup.js";
import type { SeedSlot } from "./data/frgp/types.js";

const STUDENT_DOMAIN = "@alumnos.sysa.test";
const STUDENT_DNI_BASE = 41_000_000;
/** Legajos 41001 en adelante: seed-speech puede dejar a Juan Pérez con el 30001. */
const STUDENT_LEGAJO_BASE = 41_001;
/**
 * Segunda letra de las comisiones de este seed ("1DN111" en vez de "1CN111"): no chocan con las
 * de seed-frgp ni seed-speech, y reset() borra solo estas.
 */
const COMMISSION_TAG = "D";
/** Nombres de los turnos de examen de este seed ("Turno de julio 2026", "Mesas de diciembre 2026"). */
const EXAM_SESSION_PREFIXES = ["Turno de ", "Mesas de "];
const STUDENT_PASSWORD = "Alumno123!";
const TEACHER_DOMAIN = "docentes.sysa.test";
const TEACHER_DNI_BASE = 90_000_000;
const TEACHER_PASSWORD = "Docente123!";

/** Materias con promoción (nota ≥ 8 en todos los parciales). El resto solo regulariza. */
const PROMOTION_KEYS = ["4", "8", "12", "16"];
const PROMOTION_GRADE = 8;
const PAST_PERIODS = 4;
const CHUNK = 250;

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** PRNG con semilla fija: cada corrida genera los mismos datos (salvo las fechas). */
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(2026);
const between = (min: number, max: number) => min + rand() * (max - min);
const chance = (p: number) => rand() < p;
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
/** Nota entera 1-10 alrededor de la habilidad del alumno. */
const gradeFor = (ability: number, bonus = 0) =>
  Math.max(1, Math.min(10, Math.round(ability + bonus + (rand() + rand() + rand() - 1.5) * 2)));

const DAY = 86_400_000;
const addDays = (d: Date, days: number) => new Date(d.getTime() + days * DAY);
const addWeeks = (d: Date, weeks: number) => addDays(d, weeks * 7);
const atTime = (d: Date, hour: number, minute = 0) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

async function inChunks<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

// ---------------------------------------------------------------------------
// Alumnos
// ---------------------------------------------------------------------------

interface StudentSpec {
  firstName: string;
  lastName: string;
  /** Cuántos cuatrimestres antes del actual ingresó (0 = está cursando su primer cuatrimestre). */
  admittedAgo: number;
}

/** La primera es la alumna de la demo; su recorrido está guionado en DEMO_COURSES / DEMO_FINALS. */
const STUDENTS: StudentSpec[] = [
  { firstName: "Martina", lastName: "Acosta", admittedAgo: 2 },
  // Ingresantes: primer cuatrimestre
  { firstName: "Lucas", lastName: "Benítez", admittedAgo: 0 },
  { firstName: "Camila", lastName: "Romero", admittedAgo: 0 },
  { firstName: "Tomás", lastName: "Medina", admittedAgo: 0 },
  { firstName: "Abril", lastName: "Domínguez", admittedAgo: 0 },
  // Segundo año, primer cuatrimestre
  { firstName: "Facundo", lastName: "Álvarez", admittedAgo: 2 },
  { firstName: "Agustina", lastName: "Castro", admittedAgo: 2 },
  { firstName: "Nicolás", lastName: "Molina", admittedAgo: 2 },
  { firstName: "Florencia", lastName: "Ortiz", admittedAgo: 2 },
  { firstName: "Bruno", lastName: "Quiroga", admittedAgo: 2 },
  // Segundo año, segundo cuatrimestre (cerca de recibirse)
  { firstName: "Matías", lastName: "Silva", admittedAgo: 4 },
  { firstName: "Rocío", lastName: "Navarro", admittedAgo: 4 },
  { firstName: "Joaquín", lastName: "Torres", admittedAgo: 4 },
  { firstName: "Milagros", lastName: "Peralta", admittedAgo: 4 },
  { firstName: "Santiago", lastName: "Ríos", admittedAgo: 4 },
  { firstName: "Lautaro", lastName: "Vega", admittedAgo: 4 },
];

interface CourseScript {
  /** Fracción de clases a las que asiste (sin tardanzas ni justificadas, para que sea exacto). */
  attendance: number;
  p1: number;
  p2: number;
  r1?: number;
  /** Condición que tiene que dar la regla de la app; si no da, el seed falla. */
  expect?: string;
}

/**
 * Martina (ingresó hace 2 cuatrimestres). Clave: cuatrimestres antes del actual (0 = en curso).
 *   - 1er cuatrimestre: Prog. I, Arquitectura y Matemática regulares; Org. Empresarial promocionada.
 *   - 2do cuatrimestre: Prog. II y BD I regulares; Probabilidad LIBRE (asistencia); Inglés I promocionada.
 *   - En curso: Prog. III, BD II, Metodología I (riesgo de quedar libre) e Inglés II.
 * Para la demo: inscribirse a Legislación (sin correlativas pendientes) o recursar Probabilidad;
 * Prog. IV muestra correlativas pendientes; Arquitectura queda regular para anotarse a la mesa.
 */
const DEMO_COURSES: Record<number, Record<string, CourseScript>> = {
  2: {
    "1": { attendance: 0.94, p1: 7, p2: 8, expect: ENROLLMENT_STATUS.REGULAR },
    "2": { attendance: 0.88, p1: 6, p2: 7, expect: ENROLLMENT_STATUS.REGULAR },
    "3": { attendance: 0.94, p1: 4, r1: 7, p2: 6, expect: ENROLLMENT_STATUS.REGULAR },
    "4": { attendance: 1, p1: 9, p2: 8, expect: ENROLLMENT_STATUS.APROBADA },
  },
  1: {
    "5": { attendance: 0.94, p1: 7, p2: 9, expect: ENROLLMENT_STATUS.REGULAR },
    "6": { attendance: 0.6, p1: 6, p2: 5, expect: ENROLLMENT_STATUS.LIBRE },
    "7": { attendance: 0.88, p1: 7, p2: 7, expect: ENROLLMENT_STATUS.REGULAR },
    "8": { attendance: 1, p1: 9, p2: 9, expect: ENROLLMENT_STATUS.APROBADA },
  },
  0: {
    "9": { attendance: 0.92, p1: 8, p2: 7 },
    "10": { attendance: 0.85, p1: 5, r1: 7, p2: 8 },
    "11": { attendance: 0.55, p1: 7, p2: 6 },
    "12": { attendance: 1, p1: 9, p2: 9 },
  },
};
/** Finales de Martina en el turno posterior a cada cuatrimestre. Promedio: (8+7+9+8)/4 = 8,00. */
const DEMO_FINALS: Record<number, Record<string, number>> = {
  2: { "1": 8, "3": 4 },
  1: { "3": 7, "5": 9, "7": 8 },
};

// ---------------------------------------------------------------------------
// Borrado de una corrida anterior
// ---------------------------------------------------------------------------

/**
 * Borra solo lo que crea este seed, para convivir con seed-frgp y seed-speech en la misma base:
 * sus alumnos (por DNI), sus comisiones (prefijo de COMMISSION_TAG) y sus turnos de examen.
 */
async function reset() {
  const ofCareer = { career: { careerCode: TUP.code } };
  const seedUser = { dni: { in: STUDENTS.map((_, i) => String(STUDENT_DNI_BASE + i + 1)) } };
  const seedCareer = { ...ofCareer, studentProfile: { user: seedUser } };
  const seedOffering = {
    studyPlanSubject: { studyPlan: ofCareer },
    OR: [1, 2].map((semester) => ({ commission: { startsWith: `${semester}${COMMISSION_TAG}` } })),
  };
  const enrollment = { OR: [{ studentCareer: seedCareer }, { courseOffering: seedOffering }] };

  await prisma.attendance.deleteMany({ where: { courseEnrollment: enrollment } });
  await prisma.assessmentGrade.deleteMany({ where: { courseEnrollment: enrollment } });
  await prisma.studentObservation.deleteMany({ where: { courseEnrollment: enrollment } });
  await prisma.surveySubmission.deleteMany({ where: { courseEnrollment: enrollment } });
  await prisma.courseEnrollment.deleteMany({ where: enrollment });

  await prisma.classSession.deleteMany({ where: { courseOffering: seedOffering } });
  await prisma.courseSchedule.deleteMany({ where: { courseOffering: seedOffering } });
  await prisma.teacherAssignment.deleteMany({ where: { courseOffering: seedOffering } });
  await prisma.surveyResponse.deleteMany({ where: { courseOffering: seedOffering } });
  // Los recuperatorios referencian al parcial: van primero.
  await prisma.assessment.deleteMany({ where: { courseOffering: seedOffering, recoversAssessmentId: { not: null } } });
  await prisma.assessment.deleteMany({ where: { courseOffering: seedOffering } });
  await prisma.courseOffering.deleteMany({ where: seedOffering });

  // Turnos de este seed: los que se llaman como los crea y tienen mesas de la TUP.
  const seedSession = {
    OR: EXAM_SESSION_PREFIXES.map((prefix) => ({ examName: { startsWith: prefix } })),
    examCalls: { some: { studyPlanSubject: { studyPlan: ofCareer } } },
  };
  const sessionIds = (await prisma.examSession.findMany({ where: seedSession, select: { examSessionId: true } })).map(
    (s) => s.examSessionId,
  );
  const seedCall = { examSessionId: { in: sessionIds } };
  await prisma.examEnrollment.deleteMany({ where: { OR: [{ studentCareer: seedCareer }, { examCall: seedCall }] } });
  await prisma.examCall.deleteMany({ where: seedCall });
  await prisma.examSession.deleteMany({ where: { examSessionId: { in: sessionIds } } });

  await prisma.certificate.deleteMany({ where: { studentCareer: seedCareer } });
  await prisma.studentStudyPlan.deleteMany({ where: { studentCareer: seedCareer } });
  await prisma.studentCareer.deleteMany({ where: seedCareer });
  await prisma.studentProfile.deleteMany({ where: { user: seedUser } });
  await prisma.auditLog.deleteMany({ where: { user: seedUser } });
  // Tickets que hayan abierto en una demo anterior (los mensajes se borran en cascada).
  await prisma.supportTicket.deleteMany({ where: { studentUser: seedUser } });
  // Los avisos se borran en cascada con el usuario.
  await prisma.user.deleteMany({ where: seedUser });
}

// ---------------------------------------------------------------------------
// Carrera, plan y correlatividades (se reutilizan si ya existen)
// ---------------------------------------------------------------------------

const subjectCode = (key: string) => `${TUP.subjectPrefix}-${key.padStart(2, "0")}`;

interface PlanSubject {
  key: string;
  name: string;
  spsId: number;
  order: number;
  regularGrade: number;
  promotionGrade: number | null;
  requirements: { key: string; approved: boolean }[];
}

async function ensureCareer() {
  let career = await prisma.career.findUnique({ where: { careerCode: TUP.code }, include: { studyPlans: true } });
  if (!career) {
    career = await prisma.career.create({
      data: {
        careerCode: TUP.code,
        careerName: TUP.name,
        durationYears: TUP.durationYears,
        careerDescription: TUP.description,
        studyPlans: { create: { resolution: TUP.studyPlan, isActive: true } },
      },
      include: { studyPlans: true },
    });
    const planId = career.studyPlans[0]!.studyPlanId;
    const spsByKey = new Map<string, number>();
    for (const s of TUP.subjects) {
      const subject = await prisma.subject.upsert({
        where: { subjectCode: subjectCode(s.key) },
        update: { subjectName: s.name },
        create: { subjectCode: subjectCode(s.key), subjectName: s.name },
      });
      const sps = await prisma.studyPlanSubject.create({
        data: {
          studyPlanId: planId,
          subjectId: subject.subjectId,
          subjectYear: s.year,
          semester: s.period,
          weeklyHours: s.weeklyHours,
          totalHours: s.totalHours ?? s.weeklyHours * 16,
        },
      });
      spsByKey.set(s.key, sps.studyPlanSubjectId);
    }
    for (const c of TUP.correlativities) {
      const reqs = [
        ...(c.regular ?? []).map((k) => ({ k, type: CORRELATIVITY_TYPE.REGULAR_TO_ENROLL })),
        ...(c.approved ?? []).map((k) => ({ k, type: CORRELATIVITY_TYPE.APPROVED_TO_ENROLL })),
      ];
      for (const r of reqs) {
        await prisma.subjectCorrelativity.create({
          data: { targetSubjectId: spsByKey.get(c.target)!, requiredSubjectId: spsByKey.get(r.k)!, correlativityType: r.type },
        });
      }
    }
  }

  const plan = career.studyPlans.find((p) => p.isActive) ?? career.studyPlans[0]!;
  await prisma.studyPlanSubject.updateMany({
    where: { studyPlanId: plan.studyPlanId, subject: { subjectCode: { in: PROMOTION_KEYS.map(subjectCode) } } },
    data: { promotionGrade: PROMOTION_GRADE },
  });
  const rows = await prisma.studyPlanSubject.findMany({
    where: { studyPlanId: plan.studyPlanId },
    select: {
      studyPlanSubjectId: true,
      subjectYear: true,
      semester: true,
      regularGrade: true,
      promotionGrade: true,
      subject: { select: { subjectCode: true, subjectName: true } },
      requirements: { select: { correlativityType: true, requiredSubject: { select: { subject: { select: { subjectCode: true } } } } } },
    },
  });
  const keyOf = (code: string) => String(Number(code.slice(TUP.subjectPrefix.length + 1)));

  const subjects: PlanSubject[] = rows
    .map((r) => ({
      key: keyOf(r.subject.subjectCode),
      name: r.subject.subjectName,
      spsId: r.studyPlanSubjectId,
      order: (r.subjectYear ?? 9) * 100 + (r.semester ?? 9) * 10,
      regularGrade: Number(r.regularGrade),
      promotionGrade: r.promotionGrade === null ? null : Number(r.promotionGrade),
      requirements: r.requirements
        .filter((q) => q.correlativityType !== CORRELATIVITY_TYPE.APPROVED_FOR_EXAM)
        .map((q) => ({
          key: keyOf(q.requiredSubject.subject.subjectCode),
          approved: q.correlativityType === CORRELATIVITY_TYPE.APPROVED_TO_ENROLL,
        })),
    }))
    .sort((a, b) => a.order - b.order || Number(a.key) - Number(b.key));

  return { careerId: career.careerId, studyPlanId: plan.studyPlanId, subjects };
}

// ---------------------------------------------------------------------------
// Períodos (relativos a hoy)
// ---------------------------------------------------------------------------

interface Period {
  id: number;
  year: number;
  semester: number;
  /** Cuatrimestres antes del actual (0 = en curso, -1 = el próximo). */
  ago: number;
  start: Date;
  end: Date;
  enrollEnd: Date;
}

interface PeriodDates {
  start: Date;
  end: Date;
  enrollStart: Date;
  enrollEnd: Date;
}

const earliest = (a: Date, b: Date) => (a < b ? a : b);
const latest = (a: Date, b: Date) => (a > b ? a : b);

async function setupPeriods(today: Date) {
  const currentStart = addWeeks(today, -12);
  const label = (ago: number) => {
    // Cuatrimestre calendario de hoy, corrido "ago" lugares hacia atrás.
    const index = today.getUTCFullYear() * 2 + (today.getUTCMonth() < 6 ? 0 : 1) - ago;
    return { year: Math.floor(index / 2), semester: (index % 2) + 1 };
  };
  /**
   * Crea el período con las fechas deseadas o, si ya existe (seed-frgp, seed-speech), conserva las
   * suyas y solo las amplía con `widen` para que lo que necesita la demo siga valiendo hoy.
   */
  const upsert = async (ago: number, wanted: PeriodDates, widen?: (d: PeriodDates) => PeriodDates): Promise<Period> => {
    const l = label(ago);
    const existing = await prisma.academicPeriod.findUnique({ where: { year_semester: l } });
    let d = wanted;
    if (existing) {
      d = {
        start: existing.periodStartDate,
        end: existing.periodEndDate,
        enrollStart: existing.enrollmentStartDate ?? wanted.enrollStart,
        enrollEnd: existing.enrollmentEndDate ?? wanted.enrollEnd,
      };
      if (widen) d = widen(d);
    }
    const data = { periodStartDate: d.start, periodEndDate: d.end, enrollmentStartDate: d.enrollStart, enrollmentEndDate: d.enrollEnd };
    const p = existing
      ? await prisma.academicPeriod.update({ where: { academicPeriodId: existing.academicPeriodId }, data })
      : await prisma.academicPeriod.create({ data: { ...l, ...data } });
    return { id: p.academicPeriodId, ...l, ago, start: d.start, end: d.end, enrollEnd: d.enrollEnd };
  };

  const past: Period[] = [];
  for (let ago = PAST_PERIODS; ago >= 1; ago--) {
    const start = addWeeks(currentStart, -26 * ago);
    past.push(await upsert(ago, { start, end: addWeeks(start, 16), enrollStart: addWeeks(start, -2), enrollEnd: addWeeks(start, -1) }));
  }
  const currentWanted = {
    start: currentStart,
    end: addWeeks(today, 4),
    enrollStart: addWeeks(currentStart, -2),
    enrollEnd: addWeeks(currentStart, -1),
  };
  const current = await upsert(0, currentWanted, (d) => ({
    ...d,
    start: earliest(d.start, currentWanted.start),
    end: latest(d.end, currentWanted.end),
  }));
  const nextStart = addWeeks(current.end, 8);
  const nextWanted = {
    start: nextStart,
    end: addWeeks(nextStart, 16),
    enrollStart: addDays(today, -7),
    enrollEnd: addDays(today, 45),
  };
  const next = await upsert(-1, nextWanted, (d) => ({
    ...d,
    enrollStart: earliest(d.enrollStart, nextWanted.enrollStart),
    enrollEnd: latest(d.enrollEnd, nextWanted.enrollEnd),
  }));
  return { past, current, next };
}

// ---------------------------------------------------------------------------
// Docentes (mismo criterio que seed-frgp: se reutilizan entre corridas)
// ---------------------------------------------------------------------------

function splitTeacherName(raw: string): { firstName: string; lastName: string } {
  const name = raw.trim();
  const initial = name.match(/^([A-ZÁÉÍÓÚÑ]\.)\s*(.+)$/);
  if (initial) return { firstName: initial[1]!, lastName: initial[2]! };
  const trailing = name.match(/^(.+?)\s+([A-Z]{1,3})$/);
  if (trailing) return { firstName: trailing[2]!, lastName: trailing[1]! };
  return { firstName: "Docente", lastName: name };
}

const teacherKey = (raw: string) =>
  raw.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z]/g, "").toLowerCase();

function createTeacherResolver() {
  const cache = new Map<string, number>();
  const passwordHash = bcrypt.hashSync(TEACHER_PASSWORD, 10);
  return async (raw: string): Promise<number> => {
    const key = teacherKey(raw);
    const cached = cache.get(key);
    if (cached) return cached;
    const email = `${key}@${TEACHER_DOMAIN}`;
    const existing = await prisma.user.findUnique({ where: { email }, include: { teacherProfile: true } });
    if (existing?.teacherProfile) {
      cache.set(key, existing.teacherProfile.teacherId);
      return existing.teacherProfile.teacherId;
    }
    const last = await prisma.user.findFirst({
      where: { dni: { startsWith: "9" }, email: { endsWith: `@${TEACHER_DOMAIN}` } },
      orderBy: { dni: "desc" },
      select: { dni: true },
    });
    const user = await prisma.user.create({
      data: {
        dni: String(last ? Number(last.dni) + 1 : TEACHER_DNI_BASE + 1),
        email,
        passwordHash,
        role: "PROFESOR",
        ...splitTeacherName(raw),
        teacherProfile: { create: {} },
      },
      include: { teacherProfile: true },
    });
    cache.set(key, user.teacherProfile!.teacherId);
    return user.teacherProfile!.teacherId;
  };
}

// ---------------------------------------------------------------------------
// Comisiones
// ---------------------------------------------------------------------------

type Shift = "M" | "N";
type OfferingKind = "past" | "current" | "next";

interface Offering {
  id: number;
  name: string;
  sessionIds: number[];
  p1: number;
  r1: number;
  p2: number;
  r2: number;
  titularId: number;
}

/** El TFI no tiene grilla publicada: se le asigna una franja y docentes de Metodología. */
const TFI_GRID = {
  commission: "2CN2TF",
  slots: [{ day: 3, start: "18:30", end: "22:30" }] as SeedSlot[],
  teachers: ["Casanovas", "Dirube"],
};

function gridFor(key: string, shift: Shift) {
  const options = TUP.offerings.filter((o) => o.subject === key);
  if (options.length === 0) return TFI_GRID;
  return options.find((o) => o.shift === shift) ?? options[0]!;
}

// ---------------------------------------------------------------------------
// Principal
// ---------------------------------------------------------------------------

async function main() {
  const startedAt = Date.now();
  const now = new Date();
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));

  console.log("Borrando datos de una corrida anterior...");
  await reset();

  const { careerId, studyPlanId, subjects } = await ensureCareer();
  const byKey = new Map(subjects.map((s) => [s.key, s]));
  const { past, current, next } = await setupPeriods(today);
  const resolveTeacher = createTeacherResolver();

  // --- Comisiones (se crean a medida que alguien se inscribe) ------------------
  const offerings = new Map<string, Offering>();

  async function createOffering(key: string, period: Period, shift: Shift, kind: OfferingKind): Promise<Offering> {
    const grid = gridFor(key, shift);
    const name = `${period.semester}${COMMISSION_TAG}${grid.commission.slice(2)}`;
    // En serie: dos docentes nuevos en paralelo tomarían el mismo DNI.
    const teacherIds: number[] = [];
    for (const t of grid.teachers) {
      const id = await resolveTeacher(t);
      if (!teacherIds.includes(id)) teacherIds.push(id);
    }
    const offering = await prisma.courseOffering.create({
      data: {
        studyPlanSubjectId: byKey.get(key)!.spsId,
        academicPeriodId: period.id,
        commission: name,
        capacity: 35,
        offeringStatus: kind === "past" ? OFFERING_STATUS.CERRADA : OFFERING_STATUS.ABIERTA,
        gradesClosedAt: kind === "past" ? period.end : null,
        schedules: {
          create: grid.slots.map((s) => ({ dayOfWeek: s.day, startTime: timeFromString(s.start), endTime: timeFromString(s.end) })),
        },
        teacherAssignments: {
          create: teacherIds.map((teacherId, i) => ({
            teacherId,
            assignmentRole: i === 0 ? ASSIGNMENT_ROLE.TITULAR : ASSIGNMENT_ROLE.AYUDANTE,
          })),
        },
      },
    });
    const result: Offering = { id: offering.courseOfferingId, name, sessionIds: [], p1: 0, r1: 0, p2: 0, r2: 0, titularId: teacherIds[0]! };
    if (kind === "next") return result;

    // Clases semanales: las 16 del cuatrimestre, o las que ya pasaron si está en curso.
    const sessions = [];
    for (let week = 0; week < 16; week++) {
      const date = addWeeks(period.start, week);
      if (kind === "current" && date > today) break;
      sessions.push({ courseOfferingId: result.id, sessionDate: date, sessionTopic: `Unidad ${Math.floor(week / 3) + 1} · Clase ${week + 1}` });
    }
    await prisma.classSession.createMany({ data: sessions });
    result.sessionIds = (
      await prisma.classSession.findMany({ where: { courseOfferingId: result.id }, orderBy: { sessionDate: "asc" }, select: { classSessionId: true } })
    ).map((s) => s.classSessionId);

    // 2 parciales con su recuperatorio. En curso: el 2do parcial ya tiene nota provisoria y su recuperatorio es a futuro.
    const assessment = async (name: string, type: string, week: number, closed: boolean, recovers?: number) =>
      (
        await prisma.assessment.create({
          data: {
            courseOfferingId: result.id,
            assessmentName: name,
            assessmentType: type,
            assessmentDate: addWeeks(period.start, week),
            maxScore: 10,
            isClosed: closed,
            recoversAssessmentId: recovers ?? null,
          },
        })
      ).assessmentId;
    const closedAll = kind === "past";
    result.p1 = await assessment("1er Parcial", "PARCIAL", 6, true);
    result.r1 = await assessment("Recuperatorio 1er Parcial", "RECUPERATORIO", 8, true, result.p1);
    result.p2 = await assessment("2do Parcial", "PARCIAL", kind === "current" ? 11 : 13, closedAll);
    result.r2 = await assessment("Recuperatorio 2do Parcial", "RECUPERATORIO", 14, closedAll, result.p2);
    return result;
  }

  async function offeringFor(key: string, period: Period, shift: Shift, kind: OfferingKind) {
    // Por comisión y no por turno: el TFI tiene una sola, y dos turnos no pueden crearla dos veces.
    const cacheKey = `${key}|${period.id}|${gridFor(key, shift).commission}`;
    let o = offerings.get(cacheKey);
    if (!o) offerings.set(cacheKey, (o = await createOffering(key, period, shift, kind)));
    return o;
  }

  // --- Alumnos ------------------------------------------------------------------
  console.log(`Creando ${STUDENTS.length} alumnos...`);
  const passwordHash = bcrypt.hashSync(STUDENT_PASSWORD, 10);
  async function createStudent(spec: StudentSpec, i: number) {
    const admission = spec.admittedAgo === 0 ? current : past.find((p) => p.ago === spec.admittedAgo)!;
    const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const user = await prisma.user.create({
      data: {
        dni: String(STUDENT_DNI_BASE + i + 1),
        role: "ALUMNO",
        firstName: spec.firstName,
        lastName: spec.lastName,
        email: `${plain(spec.firstName)}.${plain(spec.lastName)}${STUDENT_DOMAIN}`,
        passwordHash,
        studentProfile: { create: { legajo: String(STUDENT_LEGAJO_BASE + i) } },
      },
      include: { studentProfile: true },
    });
    const sc = await prisma.studentCareer.create({
      data: {
        studentId: user.studentProfile!.studentId,
        careerId,
        admissionYear: admission.year,
        academicStatus: "ACTIVO",
        studentStudyPlans: { create: { studyPlanId } },
      },
      include: { studentStudyPlans: true },
    });
    return {
      ...spec,
      isDemo: i === 0,
      userId: user.userId,
      dni: user.dni,
      studentCareerId: sc.studentCareerId,
      studentStudyPlanId: sc.studentStudyPlans[0]!.studentStudyPlanId,
      ability: between(5, 9.3),
      attendanceRate: between(0.7, 1),
      load: spec.admittedAgo === 0 ? 4 : pick([3, 4, 4]),
      shift: pick<Shift>(["M", "N"]),
      approved: new Set<string>(),
      regular: new Set<string>(),
      current: [] as { key: string; offering: Offering; enrollmentId: number; attendancePct: number; p2: number }[],
    };
  }
  type Student = Awaited<ReturnType<typeof createStudent>>;
  const students: Student[] = [];
  for (const [i, spec] of STUDENTS.entries()) students.push(await createStudent(spec, i));

  function eligible(s: Student): string[] {
    return subjects
      .filter((sub) => !s.approved.has(sub.key) && !s.regular.has(sub.key))
      .filter((sub) => sub.requirements.every((r) => s.approved.has(r.key) || (!r.approved && s.regular.has(r.key))))
      .map((sub) => sub.key);
  }

  /** Asistencia: exactamente round(n × (1 − tasa)) faltas en clases al azar. */
  function attendancePattern(n: number, rate: number, scripted: boolean): string[] {
    const absences = new Set<number>();
    const target = Math.round(n * (1 - rate));
    while (absences.size < target) absences.add(Math.floor(rand() * n));
    return Array.from({ length: n }, (_, i) => {
      if (absences.has(i)) return !scripted && chance(0.2) ? ATTENDANCE_STATUS.JUSTIFICADO : ATTENDANCE_STATUS.AUSENTE;
      return !scripted && chance(0.08) ? ATTENDANCE_STATUS.TARDANZA : ATTENDANCE_STATUS.PRESENTE;
    });
  }

  // --- Simulación cuatrimestre por cuatrimestre --------------------------------
  const MONTH_NAME = (d: Date) => MONTHS[d.getUTCMonth()]!;
  let finalsCount = 0;

  for (const period of [...past, current]) {
    const kind: OfferingKind = period.ago === 0 ? "current" : "past";
    const attendanceRows: { classSessionId: number; courseEnrollmentId: number; attendanceStatus: string }[] = [];
    const gradeRows: { assessmentId: number; courseEnrollmentId: number; gradeScore: number }[] = [];

    for (const s of students) {
      if (s.admittedAgo < period.ago) continue;
      const script = s.isDemo ? DEMO_COURSES[period.ago] : undefined;
      const chosen = script ? Object.keys(script) : eligible(s).slice(0, s.load);

      for (const key of chosen) {
        const sc = script?.[key];
        if (sc && !eligible(s).includes(key)) throw new Error(`Guion de la demo: ${byKey.get(key)!.name} no cumple correlativas`);
        const offering = await offeringFor(key, period, s.shift, kind);
        const enrollment = await prisma.courseEnrollment.create({
          data: {
            studentCareerId: s.studentCareerId,
            courseOfferingId: offering.id,
            enrollmentDate: addDays(period.start, -10),
            enrollmentStatus: ENROLLMENT_STATUS.INSCRIPTO,
          },
        });
        const eid = enrollment.courseEnrollmentId;

        const statuses = attendancePattern(offering.sessionIds.length, sc?.attendance ?? s.attendanceRate, !!sc);
        statuses.forEach((attendanceStatus, i) =>
          attendanceRows.push({ classSessionId: offering.sessionIds[i]!, courseEnrollmentId: eid, attendanceStatus }),
        );
        const attendancePct = attendanceSummary(statuses).attendancePercentage;

        const p1 = sc?.p1 ?? gradeFor(s.ability);
        const r1 = sc ? (sc.r1 ?? null) : p1 < 6 && chance(0.8) ? gradeFor(s.ability, 1) : null;
        const p2 = sc?.p2 ?? gradeFor(s.ability);
        const r2 = kind === "past" && !sc && p2 < 6 && chance(0.8) ? gradeFor(s.ability, 1) : null;
        gradeRows.push({ assessmentId: offering.p1, courseEnrollmentId: eid, gradeScore: p1 });
        if (r1 !== null) gradeRows.push({ assessmentId: offering.r1, courseEnrollmentId: eid, gradeScore: r1 });
        gradeRows.push({ assessmentId: offering.p2, courseEnrollmentId: eid, gradeScore: p2 });
        if (r2 !== null) gradeRows.push({ assessmentId: offering.r2, courseEnrollmentId: eid, gradeScore: r2 });

        if (kind === "current") {
          s.current.push({ key, offering, enrollmentId: eid, attendancePct, p2 });
          continue;
        }
        const condition = computeCourseCondition({
          attendancePercent: attendancePct,
          parciales: [
            { maxScore: 10, score: p1, recoveryMaxScore: 10, recoveryScore: r1 },
            { maxScore: 10, score: p2, recoveryMaxScore: 10, recoveryScore: r2 },
          ],
          regularGrade: byKey.get(key)!.regularGrade,
          promotionGrade: byKey.get(key)!.promotionGrade,
        });
        if (sc?.expect && sc.expect !== condition) {
          throw new Error(`Guion de la demo: ${byKey.get(key)!.name} dio ${condition} y se esperaba ${sc.expect}`);
        }
        await prisma.courseEnrollment.update({ where: { courseEnrollmentId: eid }, data: { enrollmentStatus: condition } });
        if (condition === ENROLLMENT_STATUS.APROBADA) s.approved.add(key);
        if (condition === ENROLLMENT_STATUS.REGULAR) s.regular.add(key);
      }
    }
    await inChunks(attendanceRows, (chunk) => prisma.attendance.createMany({ data: chunk }));
    await inChunks(gradeRows, (chunk) => prisma.assessmentGrade.createMany({ data: chunk }));
    if (kind === "current") break;

    // --- Turno de finales al terminar el cuatrimestre -----------------------------
    const examDay = addWeeks(period.end, 2);
    const session = await prisma.examSession.create({
      data: {
        examName: `Turno de ${MONTH_NAME(examDay)} ${examDay.getUTCFullYear()}`,
        examYear: examDay.getUTCFullYear(),
        sessionStartDate: examDay,
        sessionEndDate: addDays(examDay, 6),
        sessionStatus: "CERRADA",
        enrollmentStartDate: period.end,
        enrollmentEndDate: addDays(period.end, 7),
      },
    });
    const calls = new Map<string, number>();
    const callFor = async (key: string) => {
      let id = calls.get(key);
      if (!id) {
        const titular = await resolveTeacher(gridFor(key, "N").teachers[0]!);
        id = (
          await prisma.examCall.create({
            data: {
              studyPlanSubjectId: byKey.get(key)!.spsId,
              examSessionId: session.examSessionId,
              callDate: atTime(addDays(examDay, Number(key) % 6), 18, 30),
              callStatus: EXAM_CALL_STATUS.CERRADA,
              classroom: `Aula ${200 + Number(key)}`,
              teacherId: titular,
            },
          })
        ).examCallId;
        calls.set(key, id);
      }
      return id;
    };

    for (const s of students) {
      if (s.admittedAgo < period.ago) continue;
      const scripted = s.isDemo ? (DEMO_FINALS[period.ago] ?? {}) : null;
      const candidates = scripted ? Object.keys(scripted) : [...s.regular].filter(() => chance(0.55));
      for (const key of candidates) {
        if (!s.regular.has(key)) throw new Error(`Final de ${byKey.get(key)!.name} sin la cursada regular`);
        const grade = scripted?.[key] ?? gradeFor(s.ability, -0.5);
        const passed = grade >= FINAL_EXAM_PASSING_GRADE;
        await prisma.examEnrollment.create({
          data: {
            examCallId: await callFor(key),
            studentCareerId: s.studentCareerId,
            studentStudyPlanId: s.studentStudyPlanId,
            examStatus: passed ? EXAM_STATUS.APROBADO : EXAM_STATUS.DESAPROBADO,
            examGrade: grade,
          },
        });
        finalsCount++;
        if (passed) {
          s.regular.delete(key);
          s.approved.add(key);
        }
      }
    }
  }

  // --- Próximo cuatrimestre: todas las materias en ambos turnos, inscripción abierta ---
  console.log("Creando la oferta del próximo cuatrimestre...");
  for (const sub of subjects) {
    for (const shift of ["M", "N"] as const) {
      if (sub.key === "18" && shift === "M") continue;
      await offeringFor(sub.key, next, shift, "next");
    }
  }

  // --- Turno de examen con inscripción abierta ----------------------------------
  const firstCall = addDays(today, 14);
  const openSession = await prisma.examSession.create({
    data: {
      examName: `Mesas de ${MONTH_NAME(firstCall)} ${firstCall.getUTCFullYear()}`,
      examYear: firstCall.getUTCFullYear(),
      sessionStartDate: firstCall,
      sessionEndDate: addDays(firstCall, 10),
      sessionStatus: "ABIERTA",
      enrollmentStartDate: addDays(today, -3),
      enrollmentEndDate: addDays(today, 10),
    },
  });
  for (const sub of subjects.filter((x) => x.key !== "18")) {
    const n = Number(sub.key);
    await prisma.examCall.create({
      data: {
        studyPlanSubjectId: sub.spsId,
        examSessionId: openSession.examSessionId,
        callDate: atTime(addDays(firstCall, n % 8), n % 2 ? 9 : 18, n % 2 ? 0 : 30),
        callStatus: EXAM_CALL_STATUS.ABIERTA,
        classroom: n % 3 === 0 ? `Laboratorio ${(n % 4) + 1}` : `Aula ${300 + n}`,
        capacity: null,
        teacherId: await resolveTeacher(gridFor(sub.key, "N").teachers[0]!),
      },
    });
  }

  // --- Avisos -------------------------------------------------------------------
  console.log("Creando avisos...");
  const notifications: {
    userId: number;
    title: string;
    body: string;
    type: string;
    link: string | null;
    isRead: boolean;
    createdAt: Date;
  }[] = [];
  const nextLabel = `${next.semester}° cuatrimestre ${next.year}`;
  for (const s of students) {
    const add = (title: string, body: string, type: "info" | "importante", link: string | null, daysAgo: number, isRead: boolean) =>
      notifications.push({ userId: s.userId, title, body, type, link, isRead, createdAt: atTime(addDays(today, -daysAgo), 10) });

    add("Bienvenida a SysA+", "Desde acá vas a poder consultar tu estado académico, inscribirte y recibir los comunicados de la facultad.", "info", null, 80, true);
    add(
      `Inscripción a cursadas: ${nextLabel}`,
      `Ya está abierta la inscripción a cursadas del ${nextLabel}. Tenés tiempo hasta el ${iso(next.enrollEnd).split("-").reverse().join("/")}.`,
      "info",
      "/alumno/inscripcion-cursado",
      6,
      false,
    );
    add(
      openSession.examName,
      `Ya podés anotarte a las mesas de examen. La inscripción cierra el ${iso(addDays(today, 10)).split("-").reverse().join("/")}.`,
      "info",
      "/alumno/inscripcion-examen",
      3,
      !s.isDemo && chance(0.5),
    );
    add(
      "Jornada institucional: no habrá clases",
      `El ${iso(addDays(today, 5)).split("-").reverse().join("/")} se suspenden las actividades académicas por jornada institucional. Las mesas y las inscripciones no se modifican.`,
      "importante",
      null,
      1,
      false,
    );
    const graded = s.current.at(-1);
    if (graded) {
      add(
        `Nueva calificación en ${byKey.get(graded.key)!.name}`,
        `Se publicó tu nota (${graded.p2}/10) en 2do Parcial.`,
        "importante",
        "/alumno/cursado",
        2,
        false,
      );
    }
    for (const c of s.current.filter((x) => x.attendancePct < 75)) {
      add(
        `Riesgo de quedar libre en ${byKey.get(c.key)!.name}`,
        `Tu asistencia es del ${c.attendancePct}% y el mínimo es 75%. Revisá tus asistencias.`,
        "importante",
        "/alumno/asistencias",
        4,
        false,
      );
    }
  }
  await inChunks(notifications, (chunk) => prisma.notification.createMany({ data: chunk }));

  // --- Resumen ------------------------------------------------------------------
  const demo = students[0]!;
  const demoTeachers = await prisma.teacherAssignment.findMany({
    where: { courseOfferingId: { in: demo.current.map((c) => c.offering.id) }, assignmentRole: ASSIGNMENT_ROLE.TITULAR },
    select: { teacherProfile: { select: { user: { select: { dni: true, firstName: true, lastName: true } } } }, courseOffering: { select: { commission: true, studyPlanSubject: { select: { subject: { select: { subjectName: true } } } } } } },
  });
  const counts = {
    enrollments: await prisma.courseEnrollment.count({ where: { studentCareer: { careerId } } }),
    sessions: await prisma.classSession.count({ where: { courseOffering: { studyPlanSubject: { studyPlanId } } } }),
    attendances: await prisma.attendance.count({ where: { courseEnrollment: { studentCareer: { careerId } } } }),
    grades: await prisma.assessmentGrade.count({ where: { courseEnrollment: { studentCareer: { careerId } } } }),
  };
  const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
  console.log(`\n✔ Datos de la defensa listos en ${seconds} s (TUP, ${subjects.length} materias):`);
  console.log(`  - Cuatrimestre en curso: ${current.semester}° ${current.year} (${iso(current.start)} al ${iso(current.end)})`);
  console.log(`  - Historial: ${past.map((p) => `${p.semester}° ${p.year}`).join(", ")} con un turno de finales después de cada uno (${finalsCount} finales)`);
  console.log(`  - Inscripción a cursadas abierta para el ${nextLabel} hasta ${iso(next.enrollEnd)}`);
  console.log(`  - Turno abierto: "${openSession.examName}" (inscripción hasta ${iso(addDays(today, 10))})`);
  console.log(`  - ${offerings.size} comisiones, ${counts.enrollments} cursadas, ${counts.sessions} clases, ${counts.attendances} asistencias, ${counts.grades} notas`);
  console.log(`  - ${students.length} alumnos: DNI ${STUDENT_DNI_BASE + 1} a ${STUDENT_DNI_BASE + students.length} / clave ${STUDENT_PASSWORD}`);
  console.log(`\n  Alumna de la demo: ${demo.firstName} ${demo.lastName} · DNI ${demo.dni} / ${STUDENT_PASSWORD}`);
  console.log("  Docentes titulares de sus cursadas (clave " + TEACHER_PASSWORD + "):");
  for (const t of demoTeachers) {
    const u = t.teacherProfile.user;
    console.log(`    · ${t.courseOffering.studyPlanSubject.subject.subjectName} ${t.courseOffering.commission}: ${u.firstName} ${u.lastName} · DNI ${u.dni}`);
  }
}

main()
  .catch((error) => {
    console.error("Error en seed de la defensa:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
