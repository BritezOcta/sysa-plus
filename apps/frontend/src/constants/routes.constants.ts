import type { UserRole } from "../types/auth.types";

export const APP_ROUTES = {
  HOME: "/",
  ACADEMIC_OFFER: "/oferta-academica",
  ENROLLMENT: "/inscripcion-cursada",
  LOGIN: "/login",
  STUDENT_AREA: "/alumno",
  STUDENT_ATTENDANCE: "/alumno/asistencias",
  TEACHER_AREA: "/profesor",
  TEACHER_ATTENDANCE: "/profesor/asistencias",
  TEACHER_GRADES: "/profesor/notas",
  TEACHER_STUDENTS: "/profesor/alumnos",
  ADMIN_STUDENTS: "/admin/alumnos",
  ADMIN_RECORDS: "/admin/actas",
  ADMIN_REPORTS: "/admin/reportes",
  ADMIN_TEACHER_ASSIGNMENTS: "/admin/asignacion-docentes",
  ADMIN_ENROLLMENT: "/admin/inscripciones",
  ADMIN_USERS: "/admin/usuarios",
  ADMIN_TICKETS: "/admin/tickets",
  CHANGE_PASSWORD: "/cuenta/contrasena",
  VERIFY_CERTIFICATE: "/verificar",
} as const;

export const ROLE_HOME_ROUTES: Record<UserRole, string> = {
  ALUMNO: APP_ROUTES.STUDENT_AREA,
  PROFESOR: APP_ROUTES.TEACHER_AREA,
  ADMINISTRADOR: APP_ROUTES.ACADEMIC_OFFER,
};

export const ROLE_LABELS: Record<UserRole, string> = {
  ALUMNO: "Alumno",
  PROFESOR: "Profesor",
  ADMINISTRADOR: "Administrador/Director",
};
