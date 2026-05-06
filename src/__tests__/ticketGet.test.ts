import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../repositories/ticketRepository.ts', () => ({
  insertTicket: vi.fn(),
  findTicketById: vi.fn(),
  listTickets: vi.fn(),
  updateTicketStatus: vi.fn(async () => undefined),
}));

vi.mock('../repositories/phaseRepository.ts', () => ({
  insertPhase: vi.fn(),
  updatePhase: vi.fn(),
  findCompletedPhase: vi.fn(),
  findLatestCompletedPhase: vi.fn(),
  findCompletedPhasesForTicket: vi.fn(async () => []),
}));

vi.mock('../services/queueService.ts', () => ({
  sendToPhase1Queue: vi.fn(async () => undefined),
  sendToPhase2Queue: vi.fn(async () => undefined),
  sendToDLQ: vi.fn(async () => undefined),
}));

const { default: app } = await import('../app.ts');
const ticketRepo = await import('../repositories/ticketRepository.ts');
const phaseRepo = await import('../repositories/phaseRepository.ts');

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

const sampleTicket = {
  id: 'abc-123',
  subject: 'Login broken',
  body: 'I cannot log in.',
  customer_email: 'user@example.com',
  source: 'web',
  status: 'completed',
  archived: false,
  created_at: new Date(),
  updated_at: new Date(),
};

const triageOutput = {
  category: 'technical',
  priority: 'high',
  sentiment: 'frustrated',
  escalation_needed: false,
  routing_target: 'tier-2-support',
  summary: 'Customer cannot log in.',
};

const resolutionOutput = {
  customer_response: 'Hi, sorry to hear...',
  internal_note: 'Likely cache issue.',
  recommended_actions: ['Check Redis', 'Check logs'],
};

function makePhase(phase: string, output: unknown, completedAt: Date) {
  return {
    id: `phase-${phase}-${completedAt.getTime()}`,
    ticket_id: 'abc-123',
    phase,
    status: 'completed',
    output,
    attempt_count: 1,
    error_type: null,
    error_message: null,
    started_at: completedAt,
    completed_at: completedAt,
  };
}

describe('GET /api/v1/tickets/:id', () => {
  it('returns 404 when ticket does not exist', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(undefined);

    const res = await fetch(`${baseUrl}/api/v1/tickets/missing-id`);

    expect(res.status).toBe(404);
    expect(phaseRepo.findCompletedPhasesForTicket).not.toHaveBeenCalled();
  });

  it('returns ticket with both phases when both have completed', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findCompletedPhasesForTicket).mockResolvedValueOnce([
      makePhase('resolution', resolutionOutput, new Date('2026-05-06T12:30:00Z')),
      makePhase('triage', triageOutput, new Date('2026-05-06T12:29:00Z')),
    ]);

    const res = await fetch(`${baseUrl}/api/v1/tickets/abc-123`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      id: string;
      status: string;
      phases: { triage: unknown; resolution: unknown };
    };
    expect(body.id).toBe('abc-123');
    expect(body.phases.triage).toEqual(triageOutput);
    expect(body.phases.resolution).toEqual(resolutionOutput);
  });

  it('returns ticket with null phases when none have completed', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce({
      ...sampleTicket,
      status: 'pending',
    });
    vi.mocked(phaseRepo.findCompletedPhasesForTicket).mockResolvedValueOnce([]);

    const res = await fetch(`${baseUrl}/api/v1/tickets/abc-123`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { phases: { triage: unknown; resolution: unknown } };
    expect(body.phases.triage).toBeNull();
    expect(body.phases.resolution).toBeNull();
  });

  it('keeps the latest output when multiple completed rows exist for the same phase', async () => {
    const oldTriage = { ...triageOutput, summary: 'OLD summary' };
    const newTriage = { ...triageOutput, summary: 'NEW summary' };
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findCompletedPhasesForTicket).mockResolvedValueOnce([
      makePhase('triage', newTriage, new Date('2026-05-06T12:30:00Z')),
      makePhase('triage', oldTriage, new Date('2026-05-06T12:00:00Z')),
    ]);

    const res = await fetch(`${baseUrl}/api/v1/tickets/abc-123`);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      phases: { triage: { summary: string } | null };
    };
    expect(body.phases.triage?.summary).toBe('NEW summary');
  });
});
