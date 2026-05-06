import {
  insertTicket,
  findTicketById,
  listTickets,
  updateTicketStatus,
} from '../repositories/ticketRepository.ts';
import { findCompletedPhasesForTicket } from '../repositories/phaseRepository.ts';
import { sendToPhase1Queue } from './queueService.ts';
import { type CreateTicketInput } from '../validators/ticketValidator.ts';
import { logger } from '../utils/logger.ts';

async function safeUpdateStatus(id: string, status: string): Promise<void> {
  try {
    await updateTicketStatus(id, status);
  } catch (err) {
    logger.error({
      event: 'status_update_failed',
      ticket_id: id,
      target_status: status,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function createTicket(input: CreateTicketInput) {
  const id = crypto.randomUUID();

  await insertTicket({
    id,
    subject: input.subject,
    body: input.body,
    customer_email: input.customer_email,
    source: input.source,
    status: 'pending',
  });

  let status: 'pending' | 'enqueue_failed' = 'pending';
  try {
    await sendToPhase1Queue(id);
    logger.info({ event: 'ticket_submitted', ticket_id: id });
  } catch (err) {
    status = 'enqueue_failed';
    logger.warn({
      event: 'enqueue_failed',
      ticket_id: id,
      error: err instanceof Error ? err.message : String(err),
    });
    await safeUpdateStatus(id, 'enqueue_failed');
  }

  return {
    ticket_id: id,
    status,
    message:
      status === 'pending'
        ? 'Ticket received and queued for processing'
        : 'Ticket received; queueing failed and will be retried automatically',
  };
}

export async function getTicketById(id: string) {
  const ticket = await findTicketById(id);
  if (!ticket) return undefined;

  const phases = await findCompletedPhasesForTicket(id);
  const phasesByName: Record<string, unknown> = {};
  for (const p of phases) {
    if (!(p.phase in phasesByName)) {
      phasesByName[p.phase] = p.output;
    }
  }

  return {
    ...ticket,
    phases: {
      triage: phasesByName.triage ?? null,
      resolution: phasesByName.resolution ?? null,
    },
  };
}

export async function getTicketList(status?: string, page?: number, limit?: number) {
  return listTickets(status, page, limit);
}
