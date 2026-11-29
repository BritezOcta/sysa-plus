/**
 * Alta de usuarios por el Administrador (POST /admin/users).
 *
 *   TEST_DATABASE_URL="sqlserver://...;database=sysaplus_test_<algo>;..." pnpm exec tsx --test tests/userCreation.integration.test.ts
 */
import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !/;database=sysaplus_test_[a-z0-9_]+;/i.test(databaseUrl)) {
  throw new Error("TEST_DATABASE_URL debe apuntar a una base aislada sysaplus_test_*. Nunca uses la base de la aplicación.");
}
process.env.DATABASE_URL = databaseUrl;
process.env.JWT_SECRET = "user-creation-isolated-test-secret";
process.env.NODE_ENV = "test";

const { prisma } = await import("../src/lib/prisma.js");
const { createApp } = await import("../src/app.js");
const { signSessionToken } = await import("../src/lib/jwt.js");

test("alta de usuarios por el Administrador", async (t) => {
  assert.equal(await prisma.user.count(), 0, "La base de pruebas debe estar vacía");

  const admin = await prisma.user.create({
    data: { dni: "94000001", email: "admin@example.test", passwordHash: "unused", firstName: "Ada", lastName: "Admin", role: "ADMINISTRADOR", administratorProfile: { create: {} } },
  });
  const career = await prisma.career.create({ data: { careerName: "Carrera alta", careerCode: "ALTA" } });
  await prisma.studyPlan.create({ data: { careerId: career.careerId, resolution: "Plan viejo", isActive: false } });
  const plan = await prisma.studyPlan.create({ data: { careerId: career.careerId, resolution: "Plan vigente" } });
  const noPlanCareer = await prisma.career.create({ data: { careerName: "Sin plan", careerCode: "SINPLAN" } });

  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}/api`;
  const adminCookie = `sysaplus_session=${signSessionToken(admin.userId, "ADMINISTRADOR", 600)}`;

  const create = async (body: Record<string, unknown>, cookie = adminCookie) => {
    const response = await fetch(`${base}/admin/users`, {
      method: "POST",
      headers: { cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: (await response.json()) as Record<string, any> };
  };
  const login = async (dni: string, password: string) => {
    const response = await fetch(`${base}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dni, password }),
    });
    return { status: response.status, data: (await response.json()) as Record<string, any> };
  };
  const student = { role: "ALUMNO", dni: "94000010", firstName: "Ana", lastName: "Pérez", email: "Ana.Perez@Example.test", legajo: "A-100", careerId: career.careerId };

  try {
    await t.test("las opciones listan las carreras con plan activo", async () => {
      const response = await fetch(`${base}/admin/users/options`, { headers: { cookie: adminCookie } });
      const data = (await response.json()) as { careers: { id: string; name: string; plan: string }[] };
      assert.equal(response.status, 200);
      assert.deepEqual(data.careers, [{ id: String(career.careerId), name: "Carrera alta", plan: "Plan vigente" }]);
    });

    await t.test("crea un alumno con su carrera y plan; ingresa con la clave temporal y debe cambiarla", async () => {
      const res = await create(student);
      assert.equal(res.status, 201, JSON.stringify(res.data));
      assert.match(res.data.temporaryPassword, /^\S{10}$/);
      assert.equal(res.data.user.email, "ana.perez@example.test");
      assert.equal(res.data.user.legajo, "A-100");

      const created = await prisma.user.findUniqueOrThrow({
        where: { dni: student.dni },
        include: { studentProfile: { include: { studentCareers: { include: { studentStudyPlans: true } } } } },
      });
      assert.equal(created.mustChangePassword, true);
      const sc = created.studentProfile!.studentCareers[0]!;
      assert.equal(sc.careerId, career.careerId);
      assert.equal(sc.academicStatus, "ACTIVO");
      assert.equal(sc.studentStudyPlans[0]!.studyPlanId, plan.studyPlanId, "usa el plan activo, no el viejo");

      const logged = await login(student.dni, res.data.temporaryPassword);
      assert.equal(logged.status, 200);
      assert.equal(logged.data.user.mustChangePassword, true);

      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "USER_CREATED" } });
      assert.equal(audit.userId, admin.userId);
      assert.ok(!(audit.details ?? "").includes(res.data.temporaryPassword), "la clave no queda en la auditoría");
    });

    await t.test("crea un profesor y un administrador con su perfil", async () => {
      const prof = await create({ role: "PROFESOR", dni: "94000020", firstName: "Pablo", lastName: "Profe", email: "pablo@example.test" });
      assert.equal(prof.status, 201, JSON.stringify(prof.data));
      assert.ok(await prisma.teacherProfile.findFirst({ where: { user: { dni: "94000020" } } }));
      const adm = await create({ role: "ADMINISTRADOR", dni: "94000030", firstName: "Dora", lastName: "Directora", email: "dora@example.test" });
      assert.equal(adm.status, 201, JSON.stringify(adm.data));
      assert.ok(await prisma.administratorProfile.findFirst({ where: { user: { dni: "94000030" } } }));
    });

    await t.test("DNI, email y legajo repetidos se rechazan", async () => {
      const dup = (body: Record<string, unknown>) => create({ ...student, dni: "94000099", email: "otra@example.test", legajo: "B-1", ...body });
      assert.equal((await dup({ dni: student.dni })).data.code, "DUPLICATE_DNI");
      assert.equal((await dup({ email: "ANA.PEREZ@example.test" })).data.code, "DUPLICATE_EMAIL");
      assert.equal((await dup({ legajo: "A-100" })).data.code, "DUPLICATE_LEGAJO");
      assert.equal(await prisma.user.count({ where: { dni: "94000099" } }), 0);
    });

    await t.test("no crea alumnos en una carrera sin plan activo", async () => {
      const res = await create({ ...student, dni: "94000040", email: "x@example.test", legajo: "C-1", careerId: noPlanCareer.careerId });
      assert.equal(res.status, 409);
      assert.equal(res.data.code, "CAREER_NOT_AVAILABLE");
      assert.equal(await prisma.user.count({ where: { dni: "94000040" } }), 0);
    });

    await t.test("datos inválidos: 400; solo el Administrador puede crear usuarios", async () => {
      assert.equal((await create({ ...student, dni: "12" })).status, 400);
      const created = await prisma.user.findUniqueOrThrow({ where: { dni: student.dni } });
      const studentCookie = `sysaplus_session=${signSessionToken(created.userId, "ALUMNO", 600)}`;
      assert.equal((await create({ ...student, dni: "94000050" }, studentCookie)).status, 403);
    });
  } finally {
    server.close();
    await prisma.$disconnect();
  }
});
