import type { Response } from "express";
import { prisma } from "../lib/prisma.js";
import { publishChannel, subscribeChannel } from "../lib/redis.js";
import { ENROLLMENT_STATUS } from "../types/academic.js";

const COURSE_QUOTA_CHANNEL = "sysaplus:course-quota";
const HEARTBEAT_MS = 25_000;

export interface CourseQuotaEvent {
  courseOfferingId: number;
  enrolledCount: number;
  capacity: number;
  updatedAt: string;
}

export const enrollmentRealtimeService = {
  /** Lee el cupo real en SQL Server y lo publica vía Redis Pub/Sub a todos los workers. */
  async publishQuotaForOffering(courseOfferingId: number): Promise<void> {
    try {
      const offering = await prisma.courseOffering.findUnique({
        where: { courseOfferingId },
        select: {
          courseOfferingId: true,
          capacity: true,
          _count: {
            select: {
              courseEnrollments: { where: { enrollmentStatus: ENROLLMENT_STATUS.INSCRIPTO } },
            },
          },
        },
      });
      if (!offering) return;

      const event: CourseQuotaEvent = {
        courseOfferingId: offering.courseOfferingId,
        enrolledCount: offering._count.courseEnrollments,
        capacity: offering.capacity,
        updatedAt: new Date().toISOString(),
      };
      await publishChannel(COURSE_QUOTA_CHANNEL, event);
    } catch (err) {
      console.warn(
        "[realtime] no se pudo publicar cupo:",
        err instanceof Error ? err.message : err,
      );
    }
  },

  /** Mantiene una conexión SSE enviando actualizaciones de cupo en tiempo real. */
  attachQuotaStream(res: Response): void {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    res.write(": connected\n\n");

    const unsubscribe = subscribeChannel(COURSE_QUOTA_CHANNEL, (raw) => {
      if (res.writableEnded) return;
      res.write(`event: quota\ndata: ${raw}\n\n`);
    });

    const heartbeat = setInterval(() => {
      if (res.writableEnded) return;
      res.write(": ping\n\n");
    }, HEARTBEAT_MS);

    res.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  },
};
