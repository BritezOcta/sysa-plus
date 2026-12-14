/**
 * Datos para la presentación del Administrador y el Profesor (carrera TUP-2024).
 * Uso: pnpm --filter backend db:seed:speech
 *
 * Se carga encima del seed FRGP. Siempre deja estos usuarios con la clave 12345678:
 *   - Admin 11111111: el admin que ya existe (antes 20111222) o uno nuevo.
 *   - Alumno 33333333: Juan Pérez (antes 40123456) o uno nuevo.
 * Los datos de la demo se cargan una sola vez: si ya existe la profesora (DNI 22222222), se saltean.
 *
 * Qué deja armado:
 *   - Prof. Mariana López (DNI 22222222 / 12345678), con:
 *       · Programación II 2CN132 (2° cuat. 2026, abierta): 16 clases, parciales y una observación.
 *         Queda libre el martes 01/12/2026 para tomar lista en vivo.
 *       · Programación I 2CN131 (2° cuat. 2026, cerrada): condiciones finales calculadas.
 *       · Programación I 1CN111 (1° cuat. 2027): titular, comisión LLENA (10/10).
 *       · Mesas de Programación I: diciembre 2026 (cerrada, con notas) y febrero 2027 (abierta).
 *   - 1° cuatrimestre 2027 con inscripción abierta del 01/12/2026 al 12/03/2027.
 *   - Comisiones 2027 sin docente (Matemática, Arquitectura) para asignar en vivo.
 *   - Turno de febrero 2027 con 3 mesas (una "a designar").
 *   - Nota de promoción 8 en Programación I y II.
 *   - 30 alumnos de prueba (DNI 451000xx, 452000xx, 453000xx / 12345678).
 */
import bcrypt from "bcrypt";
import { prisma } from "../src/lib/prisma.js";
import { attendanceSummary } from "../src/lib/attendance.js";
import { computeCourseCondition } from "../src/lib/courseCondition.js";
import { timeFromString } from "../src/lib/schedule.js";
import {
  ASSIGNMENT_ROLE,
  ENROLLMENT_STATUS,
  EXAM_CALL_STATUS,
  EXAM_STATUS,
  FINAL_EXAM_PASSING_GRADE,
  MIN_ATTENDANCE_PERCENT,
  OFFERING_STATUS,
} from "../src/types/academic.js";

const CAREER_CODE = "TUP-2024";
const DEMO_PASSWORD = "12345678";
const DEMO_LOGINS = { admin: "11111111", student: "33333333" };
const TEACHER = { dni: "22222222", firstName: "Mariana", lastName: "López", password: DEMO_PASSWORD };
const STUDENT_PASSWORD = DEMO_PASSWORD;
const PROMOTION_GRADE = 8;
const RISK_THRESHOLD_PERCENT = 80;

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const at = (iso: string, hhmm: string) => new Date(`${iso}T${hhmm}:00.000Z`);
const weekly = (firstIso: string, count: number) =>
  Array.from({ length: count }, (_, i) => new Date(d(firstIso).getTime() + i * 7 * 86_400_000));

/** P = presente, A = ausente, T = tardanza, J = justificado. Un carácter por clase. */
const STATUS_OF: Record<string, string> = { P: "PRESENTE", A: "AUSENTE", T: "TARDANZA", J: "JUSTIFICADO" };
const statusesOf = (pattern: string) => [...pattern].map((c) => STATUS_OF[c]!);

type Student = { first: string; last: string; pattern?: string; grades?: (number | null)[] };

// --- Grupo A: Programación I 2CN131 (2° cuat. 2026, CERRADA) --------------------------------
// grades: [1er Parcial, Recup. 1er Parcial, 2do Parcial, Recup. 2do Parcial]
const GROUP_A: Student[] = [
  { first: "Tomás", last: "Acosta", pattern: "PPPPPPPPPPPPPPPP", grades: [9, null, 8.5, null] }, // promociona
  { first: "Camila", last: "Benítez", pattern: "PPPPPPAPPPPPPPPP", grades: [8, null, 9, null] }, // promociona
  { first: "Lucas", last: "Cabrera", pattern: "PPAPPPPPPPAPPPPP", grades: [7, 8, 8, null] }, // promociona con recuperatorio
  { first: "Micaela", last: "Domínguez", pattern: "PPPPPPPPAPPPPPPP", grades: [7, null, 6.5, null] }, // regular
  { first: "Franco", last: "Espósito", pattern: "PPAPPAPPPAPPPPPP", grades: [6, null, 7, null] }, // regular (81 %)
  { first: "Agustina", last: "Ferreyra", pattern: "PPPPPPPPPPPPPPPP", grades: [4, 6, 7, null] }, // regular con recuperatorio
  { first: "Nicolás", last: "Giménez", pattern: "PPPPAPPPPPPPAPPP", grades: [9, null, 7, null] }, // regular
  { first: "Sofía", last: "Herrera", pattern: "PPPPPPPAPPPPPPPP", grades: [3, 4, 5, null] }, // desaprobada
  { first: "Matías", last: "Ibáñez", pattern: "PPAPAPAPAPPAPAPP", grades: [8, null, 7, null] }, // libre (63 %)
  { first: "Julieta", last: "Juárez", pattern: "PAPAPAPAPAPAPAPA", grades: [5, null, null, null] }, // libre (50 %)
];

/** Final de diciembre 2026 (Programación I): índice en GROUP_A → nota. */
const DECEMBER_FINAL: [number, number][] = [
  [3, 8], // Micaela aprueba
  [4, 4], // Franco desaprueba
  [5, 7], // Agustina aprueba
];
/** Inscriptos a la mesa de febrero 2027 de Programación I (siguen regulares). */
const FEBRUARY_ENROLLED = [4, 6]; // Franco y Nicolás

// --- Grupo B: Programación II 2CN132 (2° cuat. 2026, ABIERTA) — demo de asistencia --------
// grades: [1er Parcial, Recup. 1er Parcial, 2do Parcial]
const GROUP_B: Student[] = [
  { first: "Valentina", last: "Luna", pattern: "PPPPPPPPPPPPPPPP", grades: [9, null, 8] },
  { first: "Joaquín", last: "Medina", pattern: "PPPPPPPTPPPPPPPP", grades: [7, null, 8] },
  { first: "Martina", last: "Navarro", pattern: "PPPJPPPPPAPPPPPP", grades: [5, 7, 6] },
  { first: "Bruno", last: "Ortiz", pattern: "PPPPPAPPPPPAPPPP", grades: [8, null, 9] },
  { first: "Abril", last: "Paz", pattern: "PPTPPPPPAPPPPPPP", grades: [6, null, 7] },
  { first: "Facundo", last: "Quiroga", pattern: "PPAPPPPAPPPPAPPP", grades: [4, null, 6] },
  { first: "Delfina", last: "Ríos", pattern: "PPPPAPPPTPPPPAPP", grades: [9, null, 9.5] },
  { first: "Santiago", last: "Romero", pattern: "PPAPPTPPAPPPPAPP", grades: [6, null, 5] }, // EN RIESGO (78 %)
  { first: "Lucía", last: "Sosa", pattern: "PPAPAPPAPAPPAPPA", grades: [3, null, null] }, // LIBRE (63 %)
  { first: "Ignacio", last: "Torres", pattern: "PPPPPPPPPPPJPPPP", grades: [7, null, 8] },
];
const OBSERVATION = {
  studentIndex: 8,
  text: "Faltó a varias clases seguidas desde octubre. Se le escribió por mail para ofrecerle la tutoría de los jueves.",
  createdAt: d("2026-11-10"),
};

// --- Grupo C: ingresantes 2027 ------------------------------------------------------------
const GROUP_C: Student[] = [
  { first: "Emilia", last: "Vázquez" }, { first: "Thiago", last: "Villalba" },
  { first: "Catalina", last: "Aguirre" }, { first: "Benjamín", last: "Blanco" },
  { first: "Renata", last: "Castro" }, { first: "Felipe", last: "Díaz" },
  { first: "Isabella", last: "Figueroa" }, { first: "Lautaro", last: "Godoy" },
  { first: "Victoria", last: "Molina" }, { first: "Mateo", last: "Peralta" },
];

const PROG_II_TOPICS = [
  "Repaso de Programación I", "Clases y objetos", "Encapsulamiento", "Constructores",
  "Herencia", "Polimorfismo", "Clases abstractas e interfaces", "Excepciones",
  "Colecciones", "Genéricos", "Archivos", "Práctica integradora",
  "Patrones básicos", "Pruebas unitarias", "Repaso 2do parcial", "Consultas",
];

function percentOf(pattern: string) {
  return attendanceSummary(statusesOf(pattern)).attendancePercentage;
}

function attendanceCondition(percent: number) {
  if (percent < MIN_ATTENDANCE_PERCENT) return ENROLLMENT_STATUS.LIBRE;
  if (percent < RISK_THRESHOLD_PERCENT) return "EN_RIESGO";
  return ENROLLMENT_STATUS.REGULAR;
}

/**
 * Deja el admin en 11111111 y a Juan Pérez en 33333333, ambos con la clave de la demo.
 * Corre siempre (también si los datos ya estaban cargados). En orden de preferencia:
 * el usuario que ya tiene ese DNI, el que tenía el DNI anterior, otro existente del rol, o uno nuevo.
 */
async function ensureDemoLogins() {
  const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const login = { passwordHash: hash, mustChangePassword: false, failedLoginAttempts: 0, lockedUntil: null };

  async function ensure(o: {
    dni: string;
    role: "ADMINISTRADOR" | "ALUMNO";
    previousDni: string;
    pickExisting?: () => Promise<{ userId: number } | null>;
    create: () => Promise<unknown>;
  }) {
    const current = await prisma.user.findUnique({ where: { dni: o.dni } });
    if (current) {
      if (current.role !== o.role) throw new Error(`El DNI ${o.dni} ya es de un ${current.role}: liberalo antes de correr el seed.`);
      await prisma.user.update({ where: { userId: current.userId }, data: login });
      return `${current.firstName} ${current.lastName}`;
    }
    const existing =
      (await prisma.user.findFirst({ where: { dni: o.previousDni, role: o.role } })) ?? (await o.pickExisting?.());
    if (existing) {
      const u = await prisma.user.update({ where: { userId: existing.userId }, data: { dni: o.dni, ...login } });
      return `${u.firstName} ${u.lastName}`;
    }
    await o.create();
    return "creado";
  }

  const admin = await ensure({
    dni: DEMO_LOGINS.admin,
    role: "ADMINISTRADOR",
    previousDni: "20111222",
    pickExisting: () => prisma.user.findFirst({ where: { role: "ADMINISTRADOR", isActive: true }, orderBy: { userId: "asc" } }),
    create: () =>
      prisma.user.create({
        data: {
          dni: DEMO_LOGINS.admin, role: "ADMINISTRADOR", firstName: "Carlos", lastName: "Gómez",
          email: "admin.demo@sysa.test", ...login, administratorProfile: { create: {} },
        },
      }),
  });

  const student = await ensure({
    dni: DEMO_LOGINS.student,
    role: "ALUMNO",
    previousDni: "40123456",
    create: async () => {
      const legajoTaken = await prisma.studentProfile.findUnique({ where: { legajo: "30001" } });
      const plan = await prisma.studyPlan.findFirst({ where: { isActive: true, career: { careerCode: CAREER_CODE } } });
      const user = await prisma.user.create({
        data: {
          dni: DEMO_LOGINS.student, role: "ALUMNO", firstName: "Juan", lastName: "Pérez",
          email: "juan.perez@alumnos.sysa.test", ...login,
          studentProfile: { create: { legajo: legajoTaken ? "39999" : "30001" } },
        },
        include: { studentProfile: true },
      });
      if (plan) {
        await prisma.studentCareer.create({
          data: {
            studentId: user.studentProfile!.studentId, careerId: plan.careerId, admissionYear: 2026,
            academicStatus: "ACTIVO", studentStudyPlans: { create: { studyPlanId: plan.studyPlanId } },
          },
        });
      }
    },
  });

  console.log(`✔ Admin: DNI ${DEMO_LOGINS.admin} (${admin}) · Alumno: DNI ${DEMO_LOGINS.student} (${student}) · clave ${DEMO_PASSWORD}`);
}

async function main() {
  await ensureDemoLogins();

  const teacher = await prisma.user.findUnique({ where: { dni: TEACHER.dni } });
  if (teacher) {
    if (teacher.role !== "PROFESOR" || teacher.lastName !== TEACHER.lastName) {
      throw new Error(`El DNI ${TEACHER.dni} ya es de ${teacher.firstName} ${teacher.lastName} (${teacher.role}): liberalo antes de correr el seed.`);
    }
    console.log(`Ya existe la profesora de la demo (DNI ${TEACHER.dni}). Los datos de la demo ya estaban cargados.`);
    return;
  }
  if (await prisma.academicPeriod.findUnique({ where: { year_semester: { year: 2027, semester: 1 } } })) {
    throw new Error("Ya existe el 1° cuatrimestre 2027: este seed lo crea. Revisá la base antes de correrlo.");
  }

  const career = await prisma.career.findUnique({
    where: { careerCode: CAREER_CODE },
    include: {
      studyPlans: {
        where: { isActive: true },
        include: { studyPlanSubjects: { include: { subject: true } } },
      },
    },
  });
  const plan = career?.studyPlans[0];
  if (!career || !plan) throw new Error(`No existe la carrera ${CAREER_CODE}: corré antes db:seed:frgp.`);

  const spsId = (code: string) => {
    const sps = plan.studyPlanSubjects.find((s) => s.subject.subjectCode === code);
    if (!sps) throw new Error(`La materia ${code} no está en el plan ${plan.resolution}`);
    return sps.studyPlanSubjectId;
  };
  const PROG1 = spsId("TUP-01");
  const ARQ = spsId("TUP-02");
  const MAT = spsId("TUP-03");
  const ORG = spsId("TUP-04");
  const PROG2 = spsId("TUP-05");

  const period2026b = await prisma.academicPeriod.findUnique({ where: { year_semester: { year: 2026, semester: 2 } } });
  if (!period2026b) throw new Error("No existe el 2° cuatrimestre 2026: corré antes db:seed:frgp.");
  const kloster = await prisma.teacherProfile.findFirst({ where: { user: { dni: "90000001", isActive: true } } });

  const teacherHash = bcrypt.hashSync(TEACHER.password, 10);
  const studentHash = bcrypt.hashSync(STUDENT_PASSWORD, 10);

  await prisma.$transaction(
    async (tx) => {
      // --- Profesora de la demo --------------------------------------------------------
      const teacherUser = await tx.user.create({
        data: {
          dni: TEACHER.dni,
          role: "PROFESOR",
          firstName: TEACHER.firstName,
          lastName: TEACHER.lastName,
          email: "mariana.lopez@docentes.sysa.test",
          passwordHash: teacherHash,
          teacherProfile: { create: {} },
        },
        include: { teacherProfile: true },
      });
      const teacherId = teacherUser.teacherProfile!.teacherId;

      // --- Alumnos ---------------------------------------------------------------------
      async function createStudents(group: Student[], dniBase: number, legajoBase: number, admissionYear: number) {
        const ids: { studentCareerId: number; studentStudyPlanId: number }[] = [];
        for (const [i, s] of group.entries()) {
          const user = await tx.user.create({
            data: {
              dni: String(dniBase + i + 1),
              role: "ALUMNO",
              firstName: s.first,
              lastName: s.last,
              email: `${dniBase + i + 1}@alumnos.sysa.test`,
              passwordHash: studentHash,
              studentProfile: { create: { legajo: String(legajoBase + i + 1) } },
            },
            include: { studentProfile: true },
          });
          const sc = await tx.studentCareer.create({
            data: {
              studentId: user.studentProfile!.studentId,
              careerId: career!.careerId,
              admissionYear,
              academicStatus: "ACTIVO",
              studentStudyPlans: { create: { studyPlanId: plan!.studyPlanId } },
            },
            include: { studentStudyPlans: true },
          });
          ids.push({ studentCareerId: sc.studentCareerId, studentStudyPlanId: sc.studentStudyPlans[0]!.studentStudyPlanId });
        }
        return ids;
      }
      const groupA = await createStudents(GROUP_A, 45_100_000, 50_100, 2026);
      const groupB = await createStudents(GROUP_B, 45_200_000, 50_200, 2026);
      const groupC = await createStudents(GROUP_C, 45_300_000, 50_300, 2027);

      // --- Nota de promoción (RF-02) ---------------------------------------------------
      await tx.studyPlanSubject.updateMany({
        where: { studyPlanSubjectId: { in: [PROG1, PROG2] }, promotionGrade: null },
        data: { promotionGrade: PROMOTION_GRADE },
      });

      async function createOffering(o: {
        sps: number;
        periodId: number;
        code: string;
        capacity: number;
        slots: [day: number, start: string, end: string][];
        titular?: number | null;
      }) {
        return tx.courseOffering.create({
          data: {
            studyPlanSubjectId: o.sps,
            academicPeriodId: o.periodId,
            commission: o.code,
            capacity: o.capacity,
            offeringStatus: OFFERING_STATUS.ABIERTA,
            schedules: {
              create: o.slots.map(([dayOfWeek, start, end]) => ({
                dayOfWeek,
                startTime: timeFromString(start),
                endTime: timeFromString(end),
              })),
            },
            ...(o.titular
              ? { teacherAssignments: { create: { teacherId: o.titular, assignmentRole: ASSIGNMENT_ROLE.TITULAR } } }
              : {}),
          },
        });
      }

      async function loadAttendance(offeringId: number, dates: Date[], topics: string[], enrollmentIds: number[], group: Student[]) {
        for (const [i, date] of dates.entries()) {
          await tx.classSession.create({
            data: {
              courseOfferingId: offeringId,
              sessionDate: date,
              sessionTopic: topics[i] ?? null,
              attendances: {
                create: group.map((s, j) => ({
                  courseEnrollmentId: enrollmentIds[j]!,
                  attendanceStatus: STATUS_OF[s.pattern![i]!]!,
                })),
              },
            },
          });
        }
      }

      async function createAssessment(offeringId: number, name: string, type: string, date: string, isClosed: boolean, recovers?: number) {
        return tx.assessment.create({
          data: {
            courseOfferingId: offeringId,
            assessmentName: name,
            assessmentType: type,
            assessmentDate: d(date),
            maxScore: 10,
            isClosed,
            recoversAssessmentId: recovers ?? null,
          },
        });
      }

      async function loadGrades(assessmentId: number, enrollmentIds: number[], group: Student[], gradeIndex: number) {
        const data = group.flatMap((s, j) => {
          const score = s.grades![gradeIndex];
          return score === null || score === undefined
            ? []
            : [{ assessmentId, courseEnrollmentId: enrollmentIds[j]!, gradeScore: score }];
        });
        if (data.length > 0) await tx.assessmentGrade.createMany({ data });
      }

      // --- Programación I 2CN131 · 2° cuat. 2026 · CERRADA (Actas y Reportes) ------------
      const prog1Closed = await createOffering({
        sps: PROG1, periodId: period2026b.academicPeriodId, code: "2CN131", capacity: 40,
        slots: [[1, "18:30", "22:30"]], titular: teacherId,
      });
      const enrA: number[] = [];
      for (const [j, s] of GROUP_A.entries()) {
        const g = s.grades!;
        const condition = computeCourseCondition({
          attendancePercent: percentOf(s.pattern!),
          regularGrade: 6,
          promotionGrade: PROMOTION_GRADE,
          parciales: [
            { maxScore: 10, score: g[0] ?? null, recoveryMaxScore: 10, recoveryScore: g[1] ?? null },
            { maxScore: 10, score: g[2] ?? null, recoveryMaxScore: 10, recoveryScore: g[3] ?? null },
          ],
        });
        const enr = await tx.courseEnrollment.create({
          data: {
            studentCareerId: groupA[j]!.studentCareerId,
            courseOfferingId: prog1Closed.courseOfferingId,
            enrollmentDate: d("2026-08-03"),
            enrollmentStatus: condition,
          },
        });
        enrA.push(enr.courseEnrollmentId);
      }
      await loadAttendance(prog1Closed.courseOfferingId, weekly("2026-08-10", 16), [], enrA, GROUP_A);
      const a1 = await createAssessment(prog1Closed.courseOfferingId, "1er Parcial", "PARCIAL", "2026-09-28", true);
      const a1r = await createAssessment(prog1Closed.courseOfferingId, "Recuperatorio 1er Parcial", "RECUPERATORIO", "2026-10-19", true, a1.assessmentId);
      const a2 = await createAssessment(prog1Closed.courseOfferingId, "2do Parcial", "PARCIAL", "2026-11-16", true);
      const a2r = await createAssessment(prog1Closed.courseOfferingId, "Recuperatorio 2do Parcial", "RECUPERATORIO", "2026-11-30", true, a2.assessmentId);
      for (const [idx, a] of [a1, a1r, a2, a2r].entries()) await loadGrades(a.assessmentId, enrA, GROUP_A, idx);
      await tx.courseOffering.update({
        where: { courseOfferingId: prog1Closed.courseOfferingId },
        data: { gradesClosedAt: at("2026-12-04", "21:00"), offeringStatus: OFFERING_STATUS.CERRADA },
      });

      // --- Programación II 2CN132 · 2° cuat. 2026 · ABIERTA (Asistencias y Observaciones) -
      const prog2Open = await createOffering({
        sps: PROG2, periodId: period2026b.academicPeriodId, code: "2CN132", capacity: 40,
        slots: [[2, "18:30", "22:30"]], titular: teacherId,
      });
      const enrB: number[] = [];
      for (const [j, s] of GROUP_B.entries()) {
        const enr = await tx.courseEnrollment.create({
          data: {
            studentCareerId: groupB[j]!.studentCareerId,
            courseOfferingId: prog2Open.courseOfferingId,
            enrollmentDate: d("2026-08-03"),
            enrollmentStatus: attendanceCondition(percentOf(s.pattern!)),
          },
        });
        enrB.push(enr.courseEnrollmentId);
      }
      // 16 martes: del 11/08 al 24/11. El martes 01/12 queda libre para la demo.
      await loadAttendance(prog2Open.courseOfferingId, weekly("2026-08-11", 16), PROG_II_TOPICS, enrB, GROUP_B);
      const b1 = await createAssessment(prog2Open.courseOfferingId, "1er Parcial", "PARCIAL", "2026-09-29", true);
      const b1r = await createAssessment(prog2Open.courseOfferingId, "Recuperatorio 1er Parcial", "RECUPERATORIO", "2026-10-20", false, b1.assessmentId);
      const b2 = await createAssessment(prog2Open.courseOfferingId, "2do Parcial", "PARCIAL", "2026-11-17", false);
      for (const [idx, a] of [b1, b1r, b2].entries()) await loadGrades(a.assessmentId, enrB, GROUP_B, idx);
      await tx.studentObservation.create({
        data: {
          courseEnrollmentId: enrB[OBSERVATION.studentIndex]!,
          teacherId,
          observationText: OBSERVATION.text,
          createdAt: OBSERVATION.createdAt,
        },
      });

      // --- 1° cuatrimestre 2027 con inscripción abierta ----------------------------------
      const period2027a = await tx.academicPeriod.create({
        data: {
          year: 2027,
          semester: 1,
          periodStartDate: d("2027-03-15"),
          periodEndDate: d("2027-07-10"),
          enrollmentStartDate: d("2026-12-01"),
          enrollmentEndDate: d("2027-03-12"),
        },
      });
      const pid = period2027a.academicPeriodId;
      const prog1Full = await createOffering({ sps: PROG1, periodId: pid, code: "1CN111", capacity: 10, slots: [[1, "18:30", "22:30"], [3, "18:30", "22:30"]], titular: teacherId });
      const matOpen = await createOffering({ sps: MAT, periodId: pid, code: "1CN111", capacity: 30, slots: [[4, "18:30", "22:30"]] });
      await createOffering({ sps: ARQ, periodId: pid, code: "1CN111", capacity: 30, slots: [[1, "18:30", "22:30"]] });
      const orgOpen = await createOffering({ sps: ORG, periodId: pid, code: "1CN111", capacity: 30, slots: [[5, "18:30", "22:30"]], titular: kloster?.teacherId ?? null });

      const enroll = (offeringId: number, students: typeof groupC) =>
        tx.courseEnrollment.createMany({
          data: students.map((s) => ({
            studentCareerId: s.studentCareerId,
            courseOfferingId: offeringId,
            enrollmentDate: d("2026-12-02"),
            enrollmentStatus: ENROLLMENT_STATUS.INSCRIPTO,
          })),
        });
      await enroll(prog1Full.courseOfferingId, groupC); // 10/10: LLENA
      await enroll(matOpen.courseOfferingId, groupC.slice(0, 6));
      await enroll(orgOpen.courseOfferingId, groupC.slice(0, 6));

      // --- Turno de diciembre 2026: mesa de Programación I cerrada ------------------------
      const december = await tx.examSession.create({
        data: {
          examName: "Turno Diciembre 2026",
          examYear: 2026,
          sessionStartDate: d("2026-12-07"),
          sessionEndDate: d("2026-12-19"),
          enrollmentStartDate: d("2026-11-23"),
          enrollmentEndDate: d("2026-12-04"),
          sessionStatus: "ABIERTA",
        },
      });
      const decCall = await tx.examCall.create({
        data: {
          examSessionId: december.examSessionId,
          studyPlanSubjectId: PROG1,
          callDate: at("2026-12-09", "18:30"),
          classroom: "Aula 201",
          capacity: 30,
          teacherId,
          callStatus: EXAM_CALL_STATUS.CERRADA,
        },
      });
      await tx.examEnrollment.createMany({
        data: DECEMBER_FINAL.map(([i, grade]) => ({
          examCallId: decCall.examCallId,
          studentCareerId: groupA[i]!.studentCareerId,
          studentStudyPlanId: groupA[i]!.studentStudyPlanId,
          examStatus: grade >= FINAL_EXAM_PASSING_GRADE ? EXAM_STATUS.APROBADO : EXAM_STATUS.DESAPROBADO,
          examGrade: grade,
        })),
      });

      // --- Turno de febrero 2027: inscripción abierta -----------------------------------
      const february = await tx.examSession.create({
        data: {
          examName: "Turno Febrero 2027",
          examYear: 2027,
          sessionStartDate: d("2027-02-08"),
          sessionEndDate: d("2027-03-05"),
          enrollmentStartDate: d("2026-12-10"),
          enrollmentEndDate: d("2027-02-03"),
          sessionStatus: "ABIERTA",
        },
      });
      const febProg1 = await tx.examCall.create({
        data: {
          examSessionId: february.examSessionId, studyPlanSubjectId: PROG1, callDate: at("2027-02-10", "18:30"),
          classroom: "Aula 201", capacity: 30, teacherId, callStatus: EXAM_CALL_STATUS.ABIERTA,
        },
      });
      await tx.examCall.create({
        data: {
          examSessionId: february.examSessionId, studyPlanSubjectId: MAT, callDate: at("2027-02-12", "18:30"),
          classroom: "Aula 105", capacity: null, teacherId: kloster?.teacherId ?? null, callStatus: EXAM_CALL_STATUS.ABIERTA,
        },
      });
      await tx.examCall.create({
        data: {
          examSessionId: february.examSessionId, studyPlanSubjectId: PROG2, callDate: at("2027-02-17", "18:30"),
          classroom: "Laboratorio 3", capacity: 25, teacherId: null, callStatus: EXAM_CALL_STATUS.ABIERTA,
        },
      });
      await tx.examEnrollment.createMany({
        data: FEBRUARY_ENROLLED.map((i) => ({
          examCallId: febProg1.examCallId,
          studentCareerId: groupA[i]!.studentCareerId,
          studentStudyPlanId: groupA[i]!.studentStudyPlanId,
          examStatus: EXAM_STATUS.INSCRIPTO,
        })),
      });
    },
    { timeout: 180_000, maxWait: 20_000 },
  );

  console.log("✔ Datos de la presentación cargados en TUP-2024.");
  console.log(`  - Profesora: DNI ${TEACHER.dni} / ${TEACHER.password}`);
  console.log(`  - Alumnos: DNI 45100001-10, 45200001-10, 45300001-10 / ${STUDENT_PASSWORD}`);
}

main()
  .catch((error) => {
    console.error("Error en seed de la presentación:", error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
