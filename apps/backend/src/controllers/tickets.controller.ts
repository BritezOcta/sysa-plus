import type { Request, Response } from "express";
import { ticketsService } from "../services/tickets.service.js";

export const ticketsController = {
  async listStudent(req: Request, res: Response) {
    const tickets = await ticketsService.listForStudent(req.user!);
    res.status(200).json({ status: "OK", tickets });
  },

  async createStudent(req: Request, res: Response) {
    const body: Record<string, unknown> = req.body ?? {};
    const ticket = await ticketsService.createForStudent(
      req.user!,
      {
        subject: body["subject"],
        category: body["category"],
        description: body["description"],
      },
      req.ip ?? null,
    );
    res.status(201).json({ status: "OK", ticket });
  },

  async replyStudent(req: Request, res: Response) {
    const body: Record<string, unknown> = req.body ?? {};
    const ticket = await ticketsService.replyAsStudent(
      req.user!,
      req.params["ticketId"],
      body["body"],
      req.ip ?? null,
    );
    res.status(201).json({ status: "OK", ticket });
  },

  async listAdmin(req: Request, res: Response) {
    const data = await ticketsService.listForAdmin(req.query["status"]);
    res.status(200).json({ status: "OK", ...data });
  },

  async pendingCountAdmin(_req: Request, res: Response) {
    const pendingCount = await ticketsService.getPendingCountForAdmin();
    res.status(200).json({ status: "OK", pendingCount });
  },

  async replyAdmin(req: Request, res: Response) {
    const body: Record<string, unknown> = req.body ?? {};
    const ticket = await ticketsService.replyAsAdmin(
      req.user!,
      req.params["ticketId"],
      { body: body["body"], status: body["status"] },
      req.ip ?? null,
    );
    res.status(201).json({ status: "OK", ticket });
  },

  async updateStatusAdmin(req: Request, res: Response) {
    const body: Record<string, unknown> = req.body ?? {};
    const ticket = await ticketsService.updateStatusAsAdmin(
      req.user!,
      req.params["ticketId"],
      body["status"],
      req.ip ?? null,
    );
    res.status(200).json({ status: "OK", ticket });
  },
};
