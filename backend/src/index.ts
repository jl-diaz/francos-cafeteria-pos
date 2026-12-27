import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { ZodError } from 'zod';
import type Database from 'better-sqlite3';
import { openDatabase } from './db/connection.js';
import { seedRealCatalog } from './db/catalog.js';
import { ensureMondayDispatchCycle } from './db/repository.js';
import { getActiveTunnelOrigin, setServerPort } from './network/tunnelManager.js';
import { resumeWhatsAppIfSaved } from './network/whatsappManager.js';
import { createApiRouter } from './routes/api.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(database: Database.Database): express.Express {
  const app = express();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'"
    );
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          callback(null, true);
          return;
        }
        const tunnelOrigin = getActiveTunnelOrigin();
        if (tunnelOrigin && origin === tunnelOrigin) {
          callback(null, true);
          return;
        }
        if (
          /^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(origin) ||
          /^http:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d{1,5})?$/.test(
            origin
          )
        ) {
          callback(null, true);
          return;
        }
        callback(Object.assign(new Error('Origen CORS no autorizado.'), { statusCode: 403 }));
      },
    })
  );
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', createApiRouter(database));

  const frontendDist = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(frontendDist) && process.env.NODE_ENV !== 'test') {
    app.use(express.static(frontendDist));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) {
        res.sendFile(path.join(frontendDist, 'index.html'));
        return;
      }
      next();
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: err.issues[0]?.message || 'Datos inválidos.',
        issues: err.issues,
      });
      return;
    }

    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      res.status(400).json({
        error: 'Ya existe un registro con ese código o identificador único.',
      });
      return;
    }

    if (err instanceof Error && err.message.includes('SQLITE_BUSY')) {
      res.status(503).json({
        error: 'La base de datos está ocupada. Intenta nuevamente en un segundo.',
      });
      return;
    }

    const hasExplicitStatus =
      typeof err === 'object' &&
      err !== null &&
      'statusCode' in err &&
      Number.isFinite(Number((err as { statusCode: unknown }).statusCode));

    const statusCode = hasExplicitStatus
      ? Number((err as { statusCode: number }).statusCode)
      : 500;

    if (!hasExplicitStatus && statusCode >= 500) {
      console.error('[API Error]', err);
      res.status(500).json({
        error: 'Error interno del servidor. Intenta nuevamente.',
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Error interno del servidor.';
    res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: message,
    });
  });

  return app;
}

if (process.env.NODE_ENV !== 'test') {
  const PORT = Number(process.env.PORT || 3000);
  setServerPort(PORT);
  const db = openDatabase();
  seedRealCatalog(db);
  ensureMondayDispatchCycle(db);
  const app = createApp(db);

  app.listen(PORT, () => {
    console.log(`Franco's Cafetería POS escuchando en http://localhost:${PORT}`);
    resumeWhatsAppIfSaved();
  });
}
