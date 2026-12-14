import { AppError } from "../lib/AppError.js";
import { ticketsRepository as repo } from "../repositories/tickets.repository.js";
import { ROLES, type AuthUser } from "../types/auth.js";
import {
  TICKET_CATEGORIES,
  TICKET_STATUS,
  type TicketCategory,
  type TicketDto,
  type TicketStatus,
} from "../types/tickets.js";
import { AUDIT_ACTIONS, auditService } from "./audit.service.js";
import { notificationsService } from "./notifications.service.js";

const VALID_STATUSES = new Set<string>(Object.values(TICKET_STATUS));
const VALID_CATEGORIES = new Set<string>(TICKET_CATEGORIES);

type TicketRecord = NonNullable<Awaited<ReturnType<typeof repo.findById>>>;

function toTicketDto(record: TicketRecord): TicketDto {
  return {
    ticketId: record.ticketId,
    subject: record.subject,
    category: (VALID_CATEGORIES.has(record.category) ? record.category : "OTRO") as TicketCategory,
    description: record.description,
    status: (VALID_STATUSES.has(record.status) ? record.status : TICKET_STATUS.PENDIENTE) as TicketStatus,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    student: {
      userId: record.studentUser.userId,
      dni: record.studentUser.dni,
      fullName: `${record.studentUser.firstName} ${record.studentUser.lastName}`,
      legajo: record.studentUser.studentProfile?.legajo ?? null,
      email: record.studentUser.email,
    },
    messages: record.messages.map((m) => ({
      messageId: m.messageId,
      authorUserId: m.author.userId,
      authorName: `${m.author.firstName} ${m.author.lastName}`,
      authorRole: m.author.role,
      body: m.body,
      createdAt: m.createdAt.toISOString(),
    })),
  };
}

function parseId(raw: unknown): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, "INVALID_INPUT", "Identificador de ticket inválido.");
  }
  return id;
}

function cleanText(raw: unknown, field: string, min: number, max: number): string {
  if (typeof raw !== "string") {
    throw new AppError(400, "INVALID_INPUT", `El campo ${field} es obligatorio.`);
  }
  const value = raw.trim();
  if (value.length < min || value.length > max) {
    throw new AppError(400, "INVALID_INPUT", `El campo ${field} debe tener entre ${min} y ${max} caracteres.`);
  }
  return value;
}

export const ticketsService = {
  async listForStudent(user: AuthUser): Promise<TicketDto[]> {
    const rows = await repo.findByStudent(user.userId);
    return rows.map(toTicketDto);
  },

  async createForStudent(
    user: AuthUser,
    input: { subject?: unknown; category?: unknown; description?: unknown },
    ipAddress: string | null,
  ): Promise<TicketDto> {
    const subject = cleanText(input.subject, "asunto", 4, 200);
    const description = cleanText(input.description, "descripción", 10, 2000);
    const rawCategory = typeof input.category === "string" ? input.category.trim().toUpperCase() : "OTRO";
    const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : "OTRO";

    const created = await repo.create({
      studentUserId: user.userId,
      subject,
      category,
      description,
    });

    await auditService.record({
      userId: user.userId,
      action: AUDIT_ACTIONS.TICKET_CREATED,
      entity: "SUPPORT_TICKET",
      entityId: String(created.ticketId),
      details: `Ticket #${created.ticketId} (${category}): ${subject}`,
      ipAddress,
    });

    const admins = await repo.findActiveAdminUserIds();
    await Promise.all(
      admins.map((admin) =>
        notificationsService.notify({
          userId: admin.userId,
          title: `Nuevo ticket #${created.ticketId}`,
          body: `${user.firstName} ${user.lastName}: ${subject}`,
          type: "importante",
          link: "/admin/tickets",
        }),
      ),
    );

    return toTicketDto(created);
  },

  async replyAsStudent(
    user: AuthUser,
    rawTicketId: unknown,
    rawBody: unknown,
    ipAddress: string | null,
  ): Promise<TicketDto> {
    const ticketId = parseId(rawTicketId);
    const body = cleanText(rawBody, "mensaje", 2, 2000);

    const existing = await repo.findById(ticketId);
    if (!existing || existing.studentUserId !== user.userId) {
      throw new AppError(404, "TICKET_NOT_FOUND", "No se encontró el ticket.");
    }
    if (existing.status === TICKET_STATUS.CERRADO) {
      throw new AppError(409, "TICKET_CLOSED", "Este ticket está cerrado y no admite nuevas respuestas.");
    }

    const nextStatus =
      existing.status === TICKET_STATUS.RESUELTO ? TICKET_STATUS.PENDIENTE : undefined;
    const updated = await repo.addMessage(ticketId, user.userId, body, nextStatus);

    await auditService.record({
      userId: user.userId,
      action: AUDIT_ACTIONS.TICKET_REPLIED,
      entity: "SUPPORT_TICKET",
      entityId: String(ticketId),
      details: `Respuesta del alumno en ticket #${ticketId}`,
      ipAddress,
    });

    return toTicketDto(updated);
  },

  async listForAdmin(rawStatus?: unknown): Promise<{ tickets: TicketDto[]; pendingCount: number }> {
    let status: TicketStatus | undefined;
    if (typeof rawStatus === "string" && rawStatus.trim() !== "" && rawStatus.toUpperCase() !== "TODOS") {
      const normalized = rawStatus.trim().toUpperCase();
      if (!VALID_STATUSES.has(normalized)) {
        throw new AppError(400, "INVALID_INPUT", "Estado de ticket inválido.");
      }
      status = normalized as TicketStatus;
    }

    const [rows, pendingCount] = await Promise.all([
      repo.findAllForAdmin(status),
      repo.countPending(),
    ]);

    return {
      tickets: rows.map(toTicketDto),
      pendingCount,
    };
  },

  async getPendingCountForAdmin(): Promise<number> {
    return repo.countPending();
  },

  async replyAsAdmin(
    user: AuthUser,
    rawTicketId: unknown,
    input: { body?: unknown; status?: unknown },
    ipAddress: string | null,
  ): Promise<TicketDto> {
    const ticketId = parseId(rawTicketId);
    const body = cleanText(input.body, "respuesta", 2, 2000);

    const existing = await repo.findById(ticketId);
    if (!existing) {
      throw new AppError(404, "TICKET_NOT_FOUND", "No se encontró el ticket.");
    }

    let nextStatus: TicketStatus | undefined;
    if (typeof input.status === "string" && input.status.trim() !== "") {
      const normalized = input.status.trim().toUpperCase();
      if (!VALID_STATUSES.has(normalized)) {
        throw new AppError(400, "INVALID_INPUT", "Estado de ticket inválido.");
      }
      nextStatus = normalized as TicketStatus;
    } else if (existing.status === TICKET_STATUS.PENDIENTE) {
      nextStatus = TICKET_STATUS.EN_PROCESO;
    }

    const updated = await repo.addMessage(ticketId, user.userId, body, nextStatus);

    await auditService.record({
      userId: user.userId,
      action: AUDIT_ACTIONS.TICKET_REPLIED,
      entity: "SUPPORT_TICKET",
      entityId: String(ticketId),
      details: `Respuesta de administrador en ticket #${ticketId}${nextStatus ? ` (estado -> ${nextStatus})` : ""}`,
      ipAddress,
    });

    await notificationsService.notify({
      userId: existing.studentUserId,
      title: `Respuesta en tu ticket #${ticketId}`,
      body: `Administración respondió a "${existing.subject}".`,
      type: "info",
      link: "/alumno/tickets",
    });

    return toTicketDto(updated);
  },

  async updateStatusAsAdmin(
    user: AuthUser,
    rawTicketId: unknown,
    rawStatus: unknown,
    ipAddress: string | null,
  ): Promise<TicketDto> {
    const ticketId = parseId(rawTicketId);
    if (typeof rawStatus !== "string" || !VALID_STATUSES.has(rawStatus.trim().toUpperCase())) {
      throw new AppError(400, "INVALID_INPUT", "Estado de ticket inválido.");
    }
    const status = rawStatus.trim().toUpperCase() as TicketStatus;

    const existing = await repo.findById(ticketId);
    if (!existing) {
      throw new AppError(404, "TICKET_NOT_FOUND", "No se encontró el ticket.");
    }

    const updated = await repo.updateStatus(ticketId, status);

    await auditService.record({
      userId: user.userId,
      action: AUDIT_ACTIONS.TICKET_STATUS_UPDATED,
      entity: "SUPPORT_TICKET",
      entityId: String(ticketId),
      details: `Estado del ticket #${ticketId}: ${existing.status} -> ${status}`,
      ipAddress,
    });

    if (user.role === ROLES.ADMINISTRADOR) {
      await notificationsService.notify({
        userId: existing.studentUserId,
        title: `Ticket #${ticketId} actualizado`,
        body: `El estado de "${existing.subject}" cambió a ${status.replace("_", " ")}.`,
        type: "info",
        link: "/alumno/tickets",
      });
    }

    return toTicketDto(updated);
  },
};
