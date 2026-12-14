export const TICKET_STATUS = {
  PENDIENTE: "PENDIENTE",
  EN_PROCESO: "EN_PROCESO",
  RESUELTO: "RESUELTO",
  CERRADO: "CERRADO",
} as const;

export type TicketStatus = (typeof TICKET_STATUS)[keyof typeof TICKET_STATUS];

export const TICKET_CATEGORIES = [
  "INSCRIPCIONES",
  "ESTADO_ACADEMICO",
  "CERTIFICADOS",
  "NOTAS_Y_ACTAS",
  "OTRO",
] as const;

export type TicketCategory = (typeof TICKET_CATEGORIES)[number];

export interface TicketMessageDto {
  messageId: number;
  authorUserId: number;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface TicketDto {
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
  messages: TicketMessageDto[];
}
