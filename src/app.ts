import express from 'express';
import ticketRoutes from './routes/ticketRoutes.ts';

const app = express();

app.use(express.json());

app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

app.use('/api/v1/tickets', ticketRoutes);

export default app;
