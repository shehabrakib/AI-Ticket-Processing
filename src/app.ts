import express, { type ErrorRequestHandler } from 'express';
import ticketRoutes from './routes/ticketRoutes.ts';
import { logger } from './utils/logger.ts';

const app = express();

app.use(express.json());

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/v1/tickets', ticketRoutes);

const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  logger.error({
    event: 'unhandled_error',
    method: req.method,
    path: req.path,
    error: err instanceof Error ? err.message : String(err),
  });
  res.status(500).json({ error: 'Internal server error' });
};

app.use(errorHandler);

export default app;
