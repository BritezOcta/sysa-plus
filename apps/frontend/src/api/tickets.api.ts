import { apiRequest } from "./httpClient";

export type TicketStatus = "PENDIENTE" | "EN_PROCESO" | "RESUELTO" | "CERRADO";
export type TicketCategory =
  | "INSCRIPCIONES"
  | "ESTADO_ACADEMICO"
  | "CERTIFICADOS"
  | "NOTAS_Y_ACTAS"
  | "OTRO";

export interface TicketMessage {
  messageId: number;
  authorUserId: number;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  ticketId: number;
  subject: string;
  category: TicketCategory;
  description: string;
  status: TicketStatus;
  createdAt: string;
  updatedAt: string;
  student: {
    userId: number;
    dni: string;
    fullName: string;
    legajo: string | null;
    email: string;
  };
  messages: TicketMessage[];
}

export const TICKET_CATEGORY_LABELS: Record<TicketCategory, string> = {
  INSCRIPCIONES: "Inscripciones",
  ESTADO_ACADEMICO: "Estado académico / Correlativas",
  CERTIFICADOS: "Certificados y trámites",
  NOTAS_Y_ACTAS: "Notas y actas",
  OTRO: "Otra consulta",
};

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  PENDIENTE: "Pendiente",
  EN_PROCESO: "En proceso",
  RESUELTO: "Resuelto",
  CERRADO: "Cerrado",
};

export const ticketsApi = {
  async listMyTickets(): Promise<SupportTicket[]> {
    const res = await apiRequest<{ status: string; tickets: SupportTicket[] }>("/tickets");
    return res.tickets;
  },

  async createTicket(input: {
    subject: string;
    category: TicketCategory;
    description: string;
  }): Promise<SupportTicket> {
    const res = await apiRequest<{ status: string; ticket: SupportTicket }>("/tickets", {
      method: "POST",
      body: input,
    });
    return res.ticket;
  },

  async replyAsStudent(ticketId: number, body: string): Promise<SupportTicket> {
    const res = await apiRequest<{ status: string; ticket: SupportTicket }>(
      `/tickets/${ticketId}/messages`,
      { method: "POST", body: { body } },
    );
    return res.ticket;
  },

  async listAdminTickets(status?: TicketStatus | "TODOS"): Promise<{
    tickets: SupportTicket[];
    pendingCount: number;
  }> {
    const query = status && status !== "TODOS" ? `?status=${encodeURIComponent(status)}` : "";
    const res = await apiRequest<{
      status: string;
      tickets: SupportTicket[];
      pendingCount: number;
    }>(`/admin/tickets${query}`);
    return { tickets: res.tickets, pendingCount: res.pendingCount };
  },

  async getAdminPendingCount(): Promise<number> {
    const res = await apiRequest<{ status: string; pendingCount: number }>(
      "/admin/tickets/pending-count",
    );
    return res.pendingCount;
  },

  async replyAsAdmin(
    ticketId: number,
    input: { body: string; status?: TicketStatus },
  ): Promise<SupportTicket> {
    const res = await apiRequest<{ status: string; ticket: SupportTicket }>(
      `/admin/tickets/${ticketId}/messages`,
      { method: "POST", body: input },
    );
    return res.ticket;
  },

  async updateStatusAsAdmin(ticketId: number, status: TicketStatus): Promise<SupportTicket> {
    const res = await apiRequest<{ status: string; ticket: SupportTicket }>(
      `/admin/tickets/${ticketId}/status`,
      { method: "PATCH", body: { status } },
    );
    return res.ticket;
  },
};
