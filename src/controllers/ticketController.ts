import type { Request, Response } from 'express';
import { createTicket, getTicketById, getTicketList } from '../services/ticketService.ts';
import { createTicketSchema } from '../validators/ticketValidator.ts';

export async function submitTicket(req: Request, res: Response): Promise<void> {
  const result = createTicketSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({
      error: 'Validation failed',
      details: result.error.issues.map((e) => e.message),
    });
    return;
  }

  const ticket = await createTicket(result.data);
  res.status(202).json(ticket);
}

export async function getTicketByIdHandler(req: Request, res: Response): Promise<void> {
  const id = req.params.id;
  if (typeof id === 'string') {
    const ticket = await getTicketById(id);
    if (!ticket) {
      res.status(404).json({ error: 'Ticket not found' });
      return;
    }
    res.status(200).json(ticket);
  } else {
    res.status(400).json({ error: 'Invalid ticket ID' });
  }
}

export async function listTicketsHandler(req: Request, res: Response): Promise<void> {
  const { status, page, limit } = req.query;

  const result = await getTicketList(
    status as string | undefined,
    page ? Number(page) : undefined,
    limit ? Number(limit) : undefined,
  );

  res.status(200).json({
    data: result.data,
    pagination: {
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
      total: result.total,
    },
  });
}
