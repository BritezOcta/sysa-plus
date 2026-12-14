import { prisma } from "../lib/prisma.js";
import { ROLES } from "../types/auth.js";
import { TICKET_STATUS, type TicketStatus } from "../types/tickets.js";

const ticketInclude = {
  studentUser: {
    select: {
      userId: true,
      dni: true,
      firstName: true,
      lastName: true,
      email: true,
      studentProfile: { select: { legajo: true } },
    },
  },
  messages: {
    orderBy: { createdAt: "asc" as const },
    include: {
      author: {
        select: {
          userId: true,
          firstName: true,
          lastName: true,
          role: true,
        },
      },
    },
  },
} as const;

export const ticketsRepository = {
  create(data: { studentUserId: number; subject: string; category: string; description: string }) {
    return prisma.supportTicket.create({
      data,
      include: ticketInclude,
    });
  },

  findById(ticketId: number) {
    return prisma.supportTicket.findUnique({
      where: { ticketId },
      include: ticketInclude,
    });
  },

  findByStudent(studentUserId: number) {
    return prisma.supportTicket.findMany({
      where: { studentUserId },
      orderBy: { updatedAt: "desc" },
      include: ticketInclude,
    });
  },

  findAllForAdmin(status?: TicketStatus) {
    return prisma.supportTicket.findMany({
      ...(status ? { where: { status } } : {}),
      orderBy: [{ updatedAt: "desc" }],
      include: ticketInclude,
    });
  },

  countPending() {
    return prisma.supportTicket.count({
      where: { status: { in: [TICKET_STATUS.PENDIENTE, TICKET_STATUS.EN_PROCESO] } },
    });
  },

  async addMessage(ticketId: number, authorUserId: number, body: string, nextStatus?: TicketStatus) {
    return prisma.$transaction(async (tx) => {
      await tx.supportTicketMessage.create({
        data: { ticketId, authorUserId, body },
      });
      return tx.supportTicket.update({
        where: { ticketId },
        data: {
          updatedAt: new Date(),
          ...(nextStatus ? { status: nextStatus } : {}),
        },
        include: ticketInclude,
      });
    });
  },

  updateStatus(ticketId: number, status: TicketStatus) {
    return prisma.supportTicket.update({
      where: { ticketId },
      data: { status, updatedAt: new Date() },
      include: ticketInclude,
    });
  },

  findActiveAdminUserIds() {
    return prisma.user.findMany({
      where: { role: ROLES.ADMINISTRADOR, isActive: true },
      select: { userId: true },
    });
  },
};
