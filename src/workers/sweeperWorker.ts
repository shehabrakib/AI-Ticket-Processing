import { eq } from 'drizzle-orm';
import { db } from '../db/connection.ts';
import { tickets } from '../db/schema.ts';
import { sendToPhase1Queue } from '../services/queueService.ts';
import { updateTicketStatus } from '../repositories/ticketRepository.ts';
import { logger } from '../utils/logger.ts';

const SWEEP_INTERVAL_MS = Number(process.env.SWEEPER_INTERVAL_MS ?? 60_000);

async function sweepStuckTickets(): Promise<void> {
  const stuck = await db.select().from(tickets).where(eq(tickets.status, 'enqueue_failed'));

  if (stuck.length === 0) return;

  logger.info({ event: 'sweeper_run', stuck_count: stuck.length });

  for (const ticket of stuck) {
    try {
      await sendToPhase1Queue(ticket.id);
      await updateTicketStatus(ticket.id, 'pending');
      logger.info({ event: 'sweeper_recovered', ticket_id: ticket.id });
    } catch (err) {
      logger.warn({
        event: 'sweeper_retry_failed',
        ticket_id: ticket.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

logger.info({ event: 'sweeper_started', interval_ms: SWEEP_INTERVAL_MS });

setInterval(() => {
  sweepStuckTickets().catch((err) => {
    logger.error({
      event: 'sweeper_crashed',
      error: err instanceof Error ? err.message : String(err),
    });
  });
}, SWEEP_INTERVAL_MS);
