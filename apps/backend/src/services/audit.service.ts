import { auditRepository, type AuditEntryInput } from "../repositories/audit.repository.js";

/** Acciones de auditoría registradas por RF-01. Los demás RF agregan las suyas. */
export const AUDIT_ACTIONS = {
  LOGIN_SUCCESS: "LOGIN_SUCCESS",
  LOGIN_FAILED: "LOGIN_FAILED",
  LOGIN_LOCKED: "LOGIN_LOCKED",
  LOGIN_INACTIVE: "LOGIN_INACTIVE",
  LOGOUT: "LOGOUT",
  PASSWORD_CHANGED: "PASSWORD_CHANGED",
  PASSWORD_RESET: "PASSWORD_RESET",
  // RF-04
  COURSE_ENROLLMENT_CREATED: "COURSE_ENROLLMENT_CREATED",
  COURSE_ENROLLMENT_CANCELLED: "COURSE_ENROLLMENT_CANCELLED",
  // RF-06
  EXAM_ENROLLMENT_CREATED: "EXAM_ENROLLMENT_CREATED",
  EXAM_ENROLLMENT_CANCELLED: "EXAM_ENROLLMENT_CANCELLED",
  // RF-10
  STUDENT_DEACTIVATED: "STUDENT_DEACTIVATED",
  STUDENT_REACTIVATED: "STUDENT_REACTIVATED",
  TEACHER_DEACTIVATED: "TEACHER_DEACTIVATED",
  TEACHER_REACTIVATED: "TEACHER_REACTIVATED",
  USER_CREATED: "USER_CREATED",
  // RF-11
  CERTIFICATE_ISSUED: "CERTIFICATE_ISSUED",
  // Tickets
  TICKET_CREATED: "TICKET_CREATED",
  TICKET_STATUS_UPDATED: "TICKET_STATUS_UPDATED",
  TICKET_REPLIED: "TICKET_REPLIED",
} as const;

export const auditService = {
  /**
   * Registra un evento de auditoría. Un fallo al auditar se loguea pero no
   * interrumpe la operación del usuario.
   */
  async record(entry: AuditEntryInput): Promise<void> {
    try {
      await auditRepository.create(entry);
    } catch (error) {
      console.error("Audit log error:", error);
    }
  },
};
