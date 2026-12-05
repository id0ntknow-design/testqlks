import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env.js';
import { openApiSpec } from './docs/openapi.js';
import {
  errorHandler,
  notFoundHandler,
  requestIdMiddleware,
} from './middlewares/errorHandler.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { catalogRouter } from './modules/catalog/catalog.routes.js';
import { hotelsRouter } from './modules/hotels/hotels.routes.js';
import { roomsRouter } from './modules/rooms/rooms.routes.js';

/** Builds the Express application with security, Swagger UI, API v1 routes, and unified error handling. */
export function createApp(): Express {
  const app = express();

  app.use(requestIdMiddleware);
  app.use(
    helmet({
      // Swagger UI inline scripts/styles require relaxed CSP on the API docs host.
      contentSecurityPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: env.CORS_ORIGINS,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api-docs.json', (_req, res) => {
    res.status(200).json(openApiSpec);
  });
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { explorer: true }));

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', catalogRouter);
  // Note: `/hotels/search` (Task 4) must be mounted before `hotelsRouter`'s `/hotels/:id`.
  app.use('/api/v1', hotelsRouter);
  app.use('/api/v1', roomsRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
