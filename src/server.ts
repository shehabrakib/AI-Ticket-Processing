import app from './app.ts';
import { logger } from './utils/logger.ts';

const PORT = process.env.PORT ?? 3000;

app.listen(PORT, () => {
  logger.info({ event: 'server_started', port: PORT });
});
