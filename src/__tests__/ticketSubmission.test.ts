import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../repositories/ticketRepository.ts', () => ({
  insertTicket: vi.fn(async (data: { id: string }) => ({ ...data, status: 'pending' })),
  findTicketById: vi.fn(),
  listTickets: vi.fn(),
  updateTicketStatus: vi.fn(async () => undefined),
}));

vi.mock('../services/queueService.ts', () => ({
  sendToPhase1Queue: vi.fn(async () => undefined),
  sendToPhase2Queue: vi.fn(async () => undefined),
  sendToDLQ: vi.fn(async () => undefined),
}));

const { default: app } = await import('../app.ts');
const repo = await import('../repositories/ticketRepository.ts');
const queue = await import('../services/queueService.ts');

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((err) => (err ? reject(err) : resolve())),
  );
});

afterEach(() => {
  vi.clearAllMocks();
});

const validPayload = {
  subject: 'Login is broken',
  body: 'I cannot log in since this morning.',
  customer_email: 'user@example.com',
  source: 'web',
};

describe('POST /api/v1/tickets', () => {
  it('accepts a valid payload, persists, enqueues, and returns 202', async () => {
    const res = await fetch(`${baseUrl}/api/v1/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validPayload),
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as { ticket_id: string; status: string };
    expect(body.ticket_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(body.status).toBe('pending');

    expect(repo.insertTicket).toHaveBeenCalledTimes(1);
    expect(repo.insertTicket).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: validPayload.subject,
        body: validPayload.body,
        customer_email: validPayload.customer_email,
        source: validPayload.source,
        status: 'pending',
      }),
    );
    expect(queue.sendToPhase1Queue).toHaveBeenCalledTimes(1);
    expect(queue.sendToPhase1Queue).toHaveBeenCalledWith(body.ticket_id);
    expect(repo.updateTicketStatus).not.toHaveBeenCalled();
  });

  it('rejects invalid payload with 400 and does not touch DB or queue', async () => {
    const res = await fetch(`${baseUrl}/api/v1/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        subject: '',
        body: '',
        customer_email: 'not-an-email',
        source: 'carrier-pigeon',
      }),
    });

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string; details: string[] };
    expect(body.error).toBe('Validation failed');
    expect(body.details.length).toBeGreaterThan(0);

    expect(repo.insertTicket).not.toHaveBeenCalled();
    expect(queue.sendToPhase1Queue).not.toHaveBeenCalled();
  });

  it('still returns 202 and marks ticket enqueue_failed when SQS push fails', async () => {
    vi.mocked(queue.sendToPhase1Queue).mockRejectedValueOnce(new Error('SQS unreachable'));

    const res = await fetch(`${baseUrl}/api/v1/tickets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(validPayload),
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as { ticket_id: string; status: string };
    expect(body.status).toBe('enqueue_failed');

    expect(repo.insertTicket).toHaveBeenCalledTimes(1);
    expect(repo.updateTicketStatus).toHaveBeenCalledWith(body.ticket_id, 'enqueue_failed');
  });
});
