import { insertTicket, findTicketById, listTickets } from '../repositories/ticketRepository.ts';
import { sendToPhase1Queue } from './queueService.ts';
import { createTicketSchema, type CreateTicketInput } from '../validators/ticketValidator.ts';
import { logger } from '../utils/logger.ts';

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

  await sendToPhase1Queue(id);

  logger.info({ event: 'ticket_submitted', ticket_id: id });

  return {
    ticket_id: id,
    status: 'pending',
    message: 'Ticket received and queued for processing',
  };
}

export async function getTicketById(id: string) {
  return findTicketById(id);
}

export async function getTicketList(status?: string, page?: number, limit?: number) {
  return listTickets(status, page, limit);
}

export { createTicketSchema };
