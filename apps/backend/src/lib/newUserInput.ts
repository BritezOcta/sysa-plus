import { AppError } from "./AppError.js";
import { ROLES, type Role } from "../types/auth.js";

export interface NewUserInput {
  role: Role;
  dni: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Solo alumnos. */
  legajo: string | null;
  /** Solo alumnos: carrera en la que se lo inscribe (con su plan activo). */
  careerId: number | null;
}

// Mismo formato de DNI que acepta el login (auth.service).
const DNI_PATTERN = /^\d{7,8}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 100;
const EMAIL_MAX = 255;
const LEGAJO_MAX = 20;

const invalid = (message: string) => new AppError(400, "VALIDATION_ERROR", message);

function requiredText(value: unknown, label: string, max: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw invalid(`Completá ${label}`);
  if (text.length > max) throw invalid(`${label[0]!.toUpperCase()}${label.slice(1)} no puede superar los ${max} caracteres`);
  return text;
}

/** Valida el body de POST /admin/users (alta de usuario por el Administrador). */
export function parseNewUserInput(body: unknown): NewUserInput {
  const raw = (body ?? {}) as Record<string, unknown>;

  const role = raw["role"];
  if (role !== ROLES.ALUMNO && role !== ROLES.PROFESOR && role !== ROLES.ADMINISTRADOR) {
    throw invalid("Elegí el rol: alumno, profesor o administrador");
  }

  const dni = typeof raw["dni"] === "string" ? raw["dni"].trim() : "";
  if (!DNI_PATTERN.test(dni)) throw invalid("El DNI debe tener 7 u 8 números, sin puntos");

  const firstName = requiredText(raw["firstName"], "el nombre", NAME_MAX);
  const lastName = requiredText(raw["lastName"], "el apellido", NAME_MAX);

  const email = requiredText(raw["email"], "el email", EMAIL_MAX).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) throw invalid("El email no tiene un formato válido");

  if (role !== ROLES.ALUMNO) return { role, dni, firstName, lastName, email, legajo: null, careerId: null };

  const legajo = requiredText(raw["legajo"], "el legajo", LEGAJO_MAX);
  const careerId = Number(raw["careerId"]);
  if (raw["careerId"] === undefined || raw["careerId"] === null || !Number.isInteger(careerId) || careerId <= 0) {
    throw invalid("Elegí la carrera del alumno");
  }
  return { role, dni, firstName, lastName, email, legajo, careerId };
}
