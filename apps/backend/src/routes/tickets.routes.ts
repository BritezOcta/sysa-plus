import { Router } from "express";
import { ticketsController } from "../controllers/tickets.controller.js";
import { requireAuth, requireRole } from "../middlewares/requireAuth.js";
import { ROLES } from "../types/auth.js";

/** Tickets del alumno (/api/tickets). */
export const studentTicketsRouter = Router();
studentTicketsRouter.use(requireAuth, requireRole(ROLES.ALUMNO));
studentTicketsRouter.get("/", ticketsController.listStudent);
studentTicketsRouter.post("/", ticketsController.createStudent);
studentTicketsRouter.post("/:ticketId/messages", ticketsController.replyStudent);

/** Tickets para administradores (/api/admin/tickets). */
export const adminTicketsRouter = Router();
adminTicketsRouter.use(requireAuth, requireRole(ROLES.ADMINISTRADOR));
adminTicketsRouter.get("/", ticketsController.listAdmin);
adminTicketsRouter.get("/pending-count", ticketsController.pendingCountAdmin);
adminTicketsRouter.post("/:ticketId/messages", ticketsController.replyAdmin);
adminTicketsRouter.patch("/:ticketId/status", ticketsController.updateStatusAdmin);
