import { randomInt } from "node:crypto";
import bcrypt from "bcrypt";
import { AppError } from "../lib/AppError.js";
import { prisma } from "../lib/prisma.js";
import { parseNewUserInput, type NewUserInput } from "../lib/newUserInput.js";
import { parseStudentStatusInput } from "../lib/studentStatus.js";
import { ROLES } from "../types/auth.js";
import { ENROLLMENT_STATUS, EXAM_STATUS } from "../types/academic.js";
import { AUDIT_ACTIONS, auditService } from "./audit.service.js";
import { todayAsDate } from "./courseEnrollment.service.js";

/** Sin 0/O ni 1/l/I para que la clave temporal se pueda dictar o copiar sin confusiones. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const TEMP_PASSWORD_LENGTH = 10;
const MAX_RESULTS = 50;

function generateTemporaryPassword(): string {
  // Garantiza al menos una mayúscula, una minúscula y un número.
  const pick = (chars: string) => chars[randomInt(chars.length)]!;
  const chars = [pick("ABCDEFGHJKLMNPQRSTUVWXYZ"), pick("abcdefghijkmnpqrstuvwxyz"), pick("23456789")];
  while (chars.length < TEMP_PASSWORD_LENGTH) chars.push(pick(ALPHABET));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j]!, chars[i]!];
  }
  return chars.join("");
}

const DUPLICATE_ERRORS = {
  dni: () => new AppError(409, "DUPLICATE_DNI", "Ya existe un usuario con ese DNI"),
  email: () => new AppError(409, "DUPLICATE_EMAIL", "Ya existe un usuario con ese email"),
  legajo: () => new AppError(409, "DUPLICATE_LEGAJO", "Ya existe un alumno con ese legajo"),
};

/** Traduce un choque con una restricción UNIQUE (dos altas simultáneas) al mismo error que la validación previa. */
function mapDuplicate(err: unknown): never {
  const text = err instanceof Error ? `${err.message} ${JSON.stringify((err as { meta?: unknown }).meta ?? "")}` : "";
  if ((err as { code?: string })?.code === "P2002" || /UNIQUE|duplicate key/i.test(text)) {
    if (text.includes("UQ_USERS_DNI")) throw DUPLICATE_ERRORS.dni();
    if (text.includes("UQ_USERS_EMAIL")) throw DUPLICATE_ERRORS.email();
    if (text.includes("UQ_STUDENT_LEGAJO")) throw DUPLICATE_ERRORS.legajo();
  }
  throw err;
}

function profileFor(input: NewUserInput, studyPlanId: number | null) {
  if (input.role === ROLES.PROFESOR) return { teacherProfile: { create: {} } };
  if (input.role === ROLES.ADMINISTRADOR) return { administratorProfile: { create: {} } };
  return {
    studentProfile: {
      create: {
        legajo: input.legajo!,
        studentCareers: {
          create: {
            careerId: input.careerId!,
            admissionYear: new Date().getFullYear(),
            academicStatus: "ACTIVO",
            studentStudyPlans: { create: { studyPlanId: studyPlanId! } },
          },
        },
      },
    },
  };
}

function parseUserId(raw: unknown): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError(400, "VALIDATION_ERROR", "El identificador de usuario no es válido");
  return id;
}

/** Administrador/Director: búsqueda de usuarios y restablecimiento de contraseña. */
export const adminUsersService = {
  async search(rawSearch: unknown, rawRole: unknown, rawStatus: unknown) {
    const search = typeof rawSearch === "string" ? rawSearch.trim() : "";
    const role = typeof rawRole === "string" && ["ALUMNO", "PROFESOR", "ADMINISTRADOR"].includes(rawRole) ? rawRole : undefined;
    const isActive = rawStatus === "active" ? true : rawStatus === "inactive" ? false : undefined;

    const users = await prisma.user.findMany({
      where: {
        ...(role ? { role } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
        ...(search
          ? {
              OR: [
                { dni: { contains: search } },
                { firstName: { contains: search } },
                { lastName: { contains: search } },
                { email: { contains: search } },
                { studentProfile: { legajo: { contains: search } } },
              ],
            }
          : {}),
      },
      select: {
        userId: true,
        dni: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        lockedUntil: true,
        lastLoginAt: true,
        deactivationReason: true,
        deactivatedAt: true,
        deactivatedByUserId: true,
        studentProfile: { select: { legajo: true } },
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      take: MAX_RESULTS,
    });

    // Quién hizo cada baja: una sola consulta para todos los usuarios listados.
    const actorIds = [...new Set(users.map((u) => u.deactivatedByUserId).filter((id): id is number => id !== null))];
    const actors = actorIds.length
      ? await prisma.user.findMany({ where: { userId: { in: actorIds } }, select: { userId: true, firstName: true, lastName: true } })
      : [];
    const actorName = new Map(actors.map((a) => [a.userId, `${a.lastName}, ${a.firstName}`]));

    const now = new Date();
    return {
      users: users.map((u) => ({
        id: String(u.userId),
        dni: u.dni,
        fullName: `${u.lastName}, ${u.firstName}`,
        email: u.email,
        role: u.role,
        legajo: u.studentProfile?.legajo ?? null,
        isActive: u.isActive,
        mustChangePassword: u.mustChangePassword,
        isLocked: !!u.lockedUntil && u.lockedUntil > now,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        deactivation:
          !u.isActive && u.deactivationReason && u.deactivatedAt
            ? {
                reason: u.deactivationReason,
                at: u.deactivatedAt.toISOString(),
                byName: u.deactivatedByUserId === null ? null : (actorName.get(u.deactivatedByUserId) ?? null),
              }
            : null,
      })),
      limit: MAX_RESULTS,
    };
  },

  /** Opciones del formulario de alta: carreras activas con plan activo (el más reciente). */
  async creationOptions() {
    const careers = await prisma.career.findMany({
      where: { isActive: true, studyPlans: { some: { isActive: true } } },
      orderBy: { careerName: "asc" },
      select: {
        careerId: true,
        careerName: true,
        studyPlans: { where: { isActive: true }, orderBy: { studyPlanId: "desc" }, take: 1, select: { resolution: true } },
      },
    });
    return { careers: careers.map((c) => ({ id: String(c.careerId), name: c.careerName, plan: c.studyPlans[0]!.resolution })) };
  },

  /**
   * Alta de un alumno, profesor o administrador. Se crea con una contraseña temporal (se devuelve una
   * sola vez) que debe cambiar al primer ingreso. Al alumno se lo inscribe en la carrera elegida con su
   * plan activo más reciente; sin eso no podría inscribirse a nada.
   */
  async createUser(body: unknown, actor: { userId: number; ipAddress: string | null }) {
    const input = parseNewUserInput(body);

    const [byDni, byEmail, byLegajo] = await Promise.all([
      prisma.user.findUnique({ where: { dni: input.dni }, select: { userId: true } }),
      prisma.user.findUnique({ where: { email: input.email }, select: { userId: true } }),
      input.legajo ? prisma.studentProfile.findUnique({ where: { legajo: input.legajo }, select: { studentId: true } }) : null,
    ]);
    if (byDni) throw DUPLICATE_ERRORS.dni();
    if (byEmail) throw DUPLICATE_ERRORS.email();
    if (byLegajo) throw DUPLICATE_ERRORS.legajo();

    let studyPlanId: number | null = null;
    if (input.role === ROLES.ALUMNO) {
      const plan = await prisma.studyPlan.findFirst({
        where: { careerId: input.careerId!, isActive: true, career: { isActive: true } },
        orderBy: { studyPlanId: "desc" },
        select: { studyPlanId: true },
      });
      if (!plan) {
        throw new AppError(409, "CAREER_NOT_AVAILABLE", "La carrera elegida no está activa o no tiene un plan de estudios activo");
      }
      studyPlanId = plan.studyPlanId;
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 10);

    const created = await prisma
      .$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            role: input.role,
            dni: input.dni,
            firstName: input.firstName,
            lastName: input.lastName,
            email: input.email,
            passwordHash,
            mustChangePassword: true,
            ...profileFor(input, studyPlanId),
          },
          select: { userId: true },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.userId,
            action: AUDIT_ACTIONS.USER_CREATED,
            entity: "USERS",
            entityId: String(user.userId),
            details: `Alta de ${input.lastName}, ${input.firstName} (DNI ${input.dni}, ${input.role}${input.legajo ? `, legajo ${input.legajo}` : ""})`,
            ipAddress: actor.ipAddress,
          },
        });
        return user;
      })
      .catch(mapDuplicate);

    return {
      user: {
        id: String(created.userId),
        dni: input.dni,
        fullName: `${input.lastName}, ${input.firstName}`,
        email: input.email,
        role: input.role,
        legajo: input.legajo,
        isActive: true,
        mustChangePassword: true,
        isLocked: false,
        lastLoginAt: null,
        deactivation: null,
      },
      temporaryPassword,
    };
  },

  /**
   * Genera una contraseña temporal (se devuelve una sola vez), desbloquea la cuenta y obliga
   * al usuario a cambiarla en su próximo inicio de sesión.
   */
  async resetPassword(rawUserId: unknown, actor: { userId: number; ipAddress: string | null }) {
    const userId = parseUserId(rawUserId);
    if (userId === actor.userId) {
      throw new AppError(
        409,
        "CANNOT_RESET_OWN_PASSWORD",
        "No podés restablecer tu propia contraseña desde acá. Usá la opción Contraseña de tu cuenta.",
      );
    }

    const user = await prisma.user.findUnique({ where: { userId }, select: { userId: true, dni: true, firstName: true, lastName: true, role: true, isActive: true } });
    if (!user) throw new AppError(404, "USER_NOT_FOUND", "El usuario indicado no existe");
    if (!user.isActive) {
      throw new AppError(409, "USER_INACTIVE", "El usuario está dado de baja; reactivalo antes de restablecer su contraseña.");
    }

    const temporaryPassword = generateTemporaryPassword();
    await prisma.user.update({
      where: { userId },
      data: {
        passwordHash: await bcrypt.hash(temporaryPassword, 10),
        mustChangePassword: true,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    await auditService.record({
      userId: actor.userId,
      action: AUDIT_ACTIONS.PASSWORD_RESET,
      entity: "USERS",
      entityId: String(userId),
      details: `Restableció la contraseña de ${user.lastName}, ${user.firstName} (DNI ${user.dni}, ${user.role})`,
      ipAddress: actor.ipAddress,
    });

    return { temporaryPassword, fullName: `${user.lastName}, ${user.firstName}`, dni: user.dni };
  },

  /**
   * RF-10: da de baja o reactiva a un alumno o a un profesor. Ninguno de los dos puede iniciar
   * sesión mientras esté de baja. Guarda el motivo, la fecha y quién hizo la baja (se ven en el
   * listado); al reactivar se limpian, y el historial completo queda en la auditoría.
   * - Alumno: la baja cancela las cursadas que todavía no empezaron y los finales futuros; las
   *   cursadas en curso se conservan. Reactivar no restaura inscripciones.
   * - Profesor: conserva sus asignaciones a comisiones (la pantalla de asignación lo marca como
   *   inactivo para que el admin lo reemplace); al reactivarlo recupera todo.
   * Cambio, cancelaciones y auditoría se guardan juntos o no se guarda nada.
   */
  async setUserStatus(rawUserId: unknown, body: unknown, actor: { userId: number; ipAddress: string | null }) {
    const userId = parseUserId(rawUserId);
    const { isActive, reason } = parseStudentStatusInput(body);
    const noChanges = () => new AppError(409, "NO_CHANGES", "No hay cambios para aplicar");

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { userId },
        select: { userId: true, dni: true, firstName: true, lastName: true, role: true, isActive: true },
      });
      if (!user) throw new AppError(404, "USER_NOT_FOUND", "El usuario indicado no existe");
      if (user.role !== ROLES.ALUMNO && user.role !== ROLES.PROFESOR) {
        throw new AppError(409, "STATUS_NOT_ALLOWED", "Solo se puede dar de baja o reactivar a alumnos y profesores");
      }
      if (user.isActive === isActive) throw noChanges();

      // El filtro por el estado actual evita que dos cambios simultáneos se apliquen dos veces.
      const updated = await tx.user.updateMany({
        where: { userId, isActive: !isActive },
        data: isActive
          ? { isActive, failedLoginAttempts: 0, lockedUntil: null, deactivationReason: null, deactivatedAt: null, deactivatedByUserId: null }
          : { isActive, deactivationReason: reason, deactivatedAt: new Date(), deactivatedByUserId: actor.userId },
      });
      if (updated.count === 0) throw noChanges();

      let cancelledCourses = 0;
      let cancelledExams = 0;
      if (!isActive && user.role === ROLES.ALUMNO) {
        const today = todayAsDate();
        // CALL_DATE guarda la hora "de pared" de la mesa en campos UTC: se compara con la hora local en esa misma convención.
        const now = new Date();
        const wallClockNow = new Date(
          Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes(), now.getSeconds()),
        );
        const ownedBy = { studentProfile: { userId } };
        cancelledCourses = (
          await tx.courseEnrollment.updateMany({
            where: {
              studentCareer: ownedBy,
              enrollmentStatus: ENROLLMENT_STATUS.INSCRIPTO,
              courseOffering: { academicPeriod: { periodStartDate: { gt: today } } },
            },
            data: { enrollmentStatus: ENROLLMENT_STATUS.CANCELADA },
          })
        ).count;
        cancelledExams = (
          await tx.examEnrollment.updateMany({
            where: { studentCareer: ownedBy, examStatus: EXAM_STATUS.INSCRIPTO, examCall: { callDate: { gt: wallClockNow } } },
            data: { examStatus: EXAM_STATUS.CANCELADA },
          })
        ).count;
      }

      const who = `${user.lastName}, ${user.firstName} (DNI ${user.dni})`;
      const isStudent = user.role === ROLES.ALUMNO;
      const action = isStudent
        ? isActive ? AUDIT_ACTIONS.STUDENT_REACTIVATED : AUDIT_ACTIONS.STUDENT_DEACTIVATED
        : isActive ? AUDIT_ACTIONS.TEACHER_REACTIVATED : AUDIT_ACTIONS.TEACHER_DEACTIVATED;
      await tx.auditLog.create({
        data: {
          userId: actor.userId,
          action,
          entity: "USERS",
          entityId: String(userId),
          details: isActive
            ? `Reactivación de ${who}. Motivo: ${reason}`
            : isStudent
              ? `Baja de ${who}. Motivo: ${reason}. Canceladas: ${cancelledCourses} cursada(s), ${cancelledExams} final(es).`
              : `Baja de ${who}. Motivo: ${reason}. Conserva sus asignaciones a comisiones.`,
          ipAddress: actor.ipAddress,
        },
      });

      return { id: String(userId), isActive, cancelledCourses, cancelledExams };
    });
  },
};
