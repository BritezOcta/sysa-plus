/**
 * Inscripción a cursadas (RF-04): una materia que el alumno está cursando en un cuatrimestre que
 * todavía no terminó se informa como en curso y no se acepta para el próximo.
 *
 *   TEST_DATABASE_URL="sqlserver://...;database=sysaplus_test_<algo>;..." pnpm exec tsx --test tests/courseEnrollmentInProgress.integration.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !/;database=sysaplus_test_[a-z0-9_]+;/i.test(databaseUrl)) {
  throw new Error("TEST_DATABASE_URL debe apuntar a una base aislada sysaplus_test_*. Nunca uses la base de la aplicación.");
}
process.env.DATABASE_URL = databaseUrl;
process.env.JWT_SECRET = "course-enrollment-in-progress-isolated-test-secret";
process.env.NODE_ENV = "test";

const { prisma } = await import("../src/lib/prisma.js");
const { createApp } = await import("../src/app.js");
const { signSessionToken } = await import("../src/lib/jwt.js");
const { timeFromString } = await import("../src/lib/schedule.js");

const day = (offset: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset));
};

test("una materia en curso se informa como tal y no se acepta para el próximo cuatrimestre", async (t) => {
  assert.equal(await prisma.user.count(), 0, "La base de pruebas debe estar vacía");

  // CURSANDO: inscripto en el cuatrimestre en curso.
  // SIN_CERRAR: inscripto en un cuatrimestre terminado que nunca se cerró (no está en curso).
  // CANCELADA: canceló la inscripción del cuatrimestre en curso.
  // LIBRE_ELECCION: nunca la cursó (control).
  const keys = ["CURSANDO", "SIN_CERRAR", "CANCELADA", "LIBRE_ELECCION"] as const;
  const career = await prisma.career.create({ data: { careerName: "Carrera en curso", careerCode: "ENCURSO" } });
  const plan = await prisma.studyPlan.create({ data: { careerId: career.careerId, resolution: "Plan en curso" } });
  const sps = {} as Record<(typeof keys)[number], number>;
  for (const key of keys) {
    const subject = await prisma.subject.create({ data: { subjectCode: `EC-${key}`, subjectName: `Materia ${key}` } });
    const row = await prisma.studyPlanSubject.create({
      data: { studyPlanId: plan.studyPlanId, subjectId: subject.subjectId, subjectYear: 1, semester: 1 },
    });
    sps[key] = row.studyPlanSubjectId;
  }

  const past = await prisma.academicPeriod.create({
    data: { year: 2090, semester: 1, periodStartDate: day(-200), periodEndDate: day(-100) },
  });
  const ongoing = await prisma.academicPeriod.create({
    data: { year: 2090, semester: 2, periodStartDate: day(-30), periodEndDate: day(60) },
  });
  const next = await prisma.academicPeriod.create({
    data: {
      year: 2091, semester: 1, periodStartDate: day(90), periodEndDate: day(200),
      enrollmentStartDate: day(-1), enrollmentEndDate: day(10),
    },
  });

  let weekday = 0;
  const offering = (key: (typeof keys)[number], academicPeriodId: number, status = "ABIERTA") =>
    prisma.courseOffering.create({
      data: {
        studyPlanSubjectId: sps[key], academicPeriodId, commission: `K-${key}`, capacity: 30, offeringStatus: status,
        // Días distintos: ninguna superposición de horarios interfiere con lo que se prueba.
        schedules: { create: [{ dayOfWeek: (weekday++ % 6) + 1, startTime: timeFromString("18:00"), endTime: timeFromString("22:00") }] },
      },
    });

  const user = await prisma.user.create({
    data: {
      dni: "94000001", email: "encurso@example.test", passwordHash: "unused", firstName: "Alumna", lastName: "En curso",
      role: "ALUMNO", studentProfile: { create: { legajo: "EC-1" } },
    },
    include: { studentProfile: true },
  });
  const sc = await prisma.studentCareer.create({
    data: { studentId: user.studentProfile!.studentId, careerId: career.careerId, admissionYear: 2090, academicStatus: "ACTIVO" },
  });
  await prisma.studentStudyPlan.create({ data: { studentCareerId: sc.studentCareerId, studyPlanId: plan.studyPlanId } });

  const enroll = async (courseOfferingId: number, enrollmentStatus: string) =>
    prisma.courseEnrollment.create({ data: { studentCareerId: sc.studentCareerId, courseOfferingId, enrollmentStatus } });
  await enroll((await offering("CURSANDO", ongoing.academicPeriodId)).courseOfferingId, "INSCRIPTO");
  await enroll((await offering("SIN_CERRAR", past.academicPeriodId, "CERRADA")).courseOfferingId, "INSCRIPTO");
  await enroll((await offering("CANCELADA", ongoing.academicPeriodId)).courseOfferingId, "CANCELADA");

  const nextOfferings = {} as Record<(typeof keys)[number], number>;
  for (const key of keys) nextOfferings[key] = (await offering(key, next.academicPeriodId)).courseOfferingId;

  const cookie = `sysaplus_session=${signSessionToken(user.userId, "ALUMNO", 600)}`;
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api`;

  const post = async (courseOfferingId: number) => {
    const response = await fetch(`${base}/course-enrollments`, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ courseOfferingId }),
    });
    const data = (await response.json()) as { code?: string; message?: string };
    return { status: response.status, code: data.code, message: data.message };
  };

  try {
    await t.test("la lista marca en qué cuatrimestre está cursando la materia, y solo esa", async () => {
      const response = await fetch(`${base}/course-enrollments`, { headers: { cookie } });
      assert.equal(response.status, 200);
      const data = (await response.json()) as {
        subjects: { subjectCode: string; inProgressPeriod: { year: number; semester: number } | null }[];
      };
      assert.deepEqual(
        Object.fromEntries(data.subjects.map((s) => [s.subjectCode, s.inProgressPeriod])),
        {
          "EC-CURSANDO": { year: 2090, semester: 2 },
          "EC-SIN_CERRAR": null,
          "EC-CANCELADA": null,
          "EC-LIBRE_ELECCION": null,
        },
      );
    });

    await t.test("inscribirse a la materia que está cursando → 409 SUBJECT_IN_PROGRESS", async () => {
      const result = await post(nextOfferings.CURSANDO);
      assert.equal(result.status, 409);
      assert.equal(result.code, "SUBJECT_IN_PROGRESS");
      assert.match(result.message ?? "", /Materia CURSANDO/);
      assert.equal(await prisma.courseEnrollment.count({ where: { courseOfferingId: nextOfferings.CURSANDO } }), 0);
    });

    await t.test("una cursada sin cerrar de un cuatrimestre terminado no bloquea la inscripción", async () => {
      assert.equal((await post(nextOfferings.SIN_CERRAR)).status, 201);
    });

    await t.test("una inscripción cancelada del cuatrimestre en curso no bloquea la inscripción", async () => {
      assert.equal((await post(nextOfferings.CANCELADA)).status, 201);
    });

    await t.test("una materia que nunca cursó se sigue pudiendo inscribir", async () => {
      assert.equal((await post(nextOfferings.LIBRE_ELECCION)).status, 201);
    });
  } finally {
    server.close();
    await prisma.$disconnect();
  }
});
