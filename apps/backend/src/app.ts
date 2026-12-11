import cookieParser from "cookie-parser";
import express from "express";
import { apiRouter } from "./routes/index.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import { blockBannedIps } from "./middlewares/ipBlocklist.js";
import { notFound } from "./middlewares/notFound.js";
import { requestContext } from "./middlewares/requestContext.js";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  // Detrás de nginx (Docker) o del proxy de Vite: req.ip toma la IP que agrega el proxy
  // en X-Forwarded-For, no la del contenedor. Lo usan la auditoría y el límite de login por IP.
  app.set("trust proxy", 1);
  // Primero el contexto: así toda respuesta (incluido un bloqueo) queda en los logs.
  app.use(requestContext);
  app.use(blockBannedIps);
  // Un body más grande que esto es abuso; nginx corta antes en producción.
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use("/api", apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
