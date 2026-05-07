import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@aws-sdk/client-sqs';
import { DeleteMessageCommand } from '@aws-sdk/client-sqs';

vi.mock('../repositories/ticketRepository.ts', () => ({
  findTicketById: vi.fn(),
  updateTicketStatus: vi.fn(async () => undefined),
}));

vi.mock('../repositories/phaseRepository.ts', () => ({
  insertPhase: vi.fn(async (data: { id: string }) => ({
    ...data,
    status: 'running',
    output: null,
    attempt_count: 1,
    error_type: null,
    error_message: null,
    started_at: new Date(),
    completed_at: null,
  })),
  updatePhase: vi.fn(async () => undefined),
}));

vi.mock('../services/queueService.ts', () => ({
  sendToPhase1Queue: vi.fn(async () => undefined),
  sendToPhase2Queue: vi.fn(async () => undefined),
  sendToDLQ: vi.fn(async () => undefined),
}));

vi.mock('../services/aiService.ts', () => ({
  triageTicket: vi.fn(),
}));

vi.mock('../queues/sqsClient.ts', () => ({
  sqsClient: { send: vi.fn(async () => ({})) },
}));

vi.mock('../queues/queueUrls.ts', () => ({
  PHASE1_QUEUE_URL: 'http://localhost:4566/000000000000/ticket-phase-1',
  PHASE2_QUEUE_URL: 'http://localhost:4566/000000000000/ticket-phase-2',
  DLQ_URL: 'http://localhost:4566/000000000000/ticket-dlq',
}));

const { processMessage } = await import('../workers/phase1Worker.ts');
const ticketRepo = await import('../repositories/ticketRepository.ts');
const phaseRepo = await import('../repositories/phaseRepository.ts');
const queueService = await import('../services/queueService.ts');
const aiService = await import('../services/aiService.ts');
const sqs = await import('../queues/sqsClient.ts');

afterEach(() => {
  vi.clearAllMocks();
});

const validTriageOutput = {
  category: 'technical' as const,
  priority: 'high' as const,
  sentiment: 'frustrated' as const,
  escalation_needed: false,
  routing_target: 'tier-2-support' as const,
  summary: 'Customer cannot log in.',
};

const sampleTicket = {
  id: 'abc-123',
  subject: 'Login broken',
  body: 'I cannot log in.',
  customer_email: 'user@example.com',
  source: 'web',
  status: 'pending',
  archived: false,
  created_at: new Date(),
  updated_at: new Date(),
};

function makeMessage(body: unknown, receiveCount = 1, receiptHandle = 'rh-1'): Message {
  return {
    MessageId: 'm-1',
    ReceiptHandle: receiptHandle,
    Body: typeof body === 'string' ? body : JSON.stringify(body),
    Attributes: { ApproximateReceiveCount: String(receiveCount) },
  };
}

describe('processMessage', () => {
  it('runs the full happy path: triage → completed → Phase 2 enqueue → SQS delete', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(aiService.triageTicket).mockResolvedValueOnce(validTriageOutput);

    await processMessage(makeMessage({ ticket_id: 'abc-123' }));

    expect(ticketRepo.updateTicketStatus).toHaveBeenCalledWith('abc-123', 'processing');
    expect(phaseRepo.insertPhase).toHaveBeenCalledWith(
      expect.objectContaining({
        ticket_id: 'abc-123',
        phase: 'triage',
        status: 'running',
        attempt_count: 1,
      }),
    );
    expect(aiService.triageTicket).toHaveBeenCalledWith({
      subject: 'Login broken',
      body: 'I cannot log in.',
    });
    expect(phaseRepo.updatePhase).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'completed', output: validTriageOutput }),
    );
    expect(queueService.sendToPhase2Queue).toHaveBeenCalledWith('abc-123');
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('deletes the message and skips DB work when the body is malformed JSON', async () => {
    await processMessage(makeMessage('not-json-at-all'));

    expect(ticketRepo.findTicketById).not.toHaveBeenCalled();
    expect(ticketRepo.updateTicketStatus).not.toHaveBeenCalled();
    expect(phaseRepo.insertPhase).not.toHaveBeenCalled();
    expect(aiService.triageTicket).not.toHaveBeenCalled();
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('deletes the message and skips processing when the ticket is not found', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(undefined);

    await processMessage(makeMessage({ ticket_id: 'missing-id' }));

    expect(ticketRepo.updateTicketStatus).not.toHaveBeenCalled();
    expect(phaseRepo.insertPhase).not.toHaveBeenCalled();
    expect(aiService.triageTicket).not.toHaveBeenCalled();
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('marks the phase failed, rethrows, and does NOT delete the message when AI fails', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(aiService.triageTicket).mockRejectedValueOnce(new Error('Claude 429'));

    await expect(processMessage(makeMessage({ ticket_id: 'abc-123' }))).rejects.toThrow(
      'Claude 429',
    );

    expect(phaseRepo.updatePhase).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'failed',
        error_type: 'ai_failure',
        error_message: 'Claude 429',
      }),
    );
    expect(queueService.sendToPhase2Queue).not.toHaveBeenCalled();

    const sqsCalls = vi.mocked(sqs.sqsClient.send).mock.calls;
    const deleteCalls = sqsCalls.filter(([cmd]) => cmd instanceof DeleteMessageCommand);
    expect(deleteCalls).toHaveLength(0);
  });

  it('does NOT mark the ticket failed on attempts before the cap', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(aiService.triageTicket).mockRejectedValueOnce(new Error('Groq down'));

    await expect(
      processMessage(makeMessage({ ticket_id: 'abc-123' }, 2)),
    ).rejects.toThrow('Groq down');

    const failedCalls = vi
      .mocked(ticketRepo.updateTicketStatus)
      .mock.calls.filter(([, status]) => status === 'failed');
    expect(failedCalls).toHaveLength(0);
  });

  it('marks the ticket failed when AI fails on the final attempt (receiveCount=3)', async () => {
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(aiService.triageTicket).mockRejectedValueOnce(new Error('Groq down'));

    await expect(
      processMessage(makeMessage({ ticket_id: 'abc-123' }, 3)),
    ).rejects.toThrow('Groq down');

    expect(ticketRepo.updateTicketStatus).toHaveBeenCalledWith('abc-123', 'failed');
    expect(phaseRepo.insertPhase).toHaveBeenCalledWith(
      expect.objectContaining({ attempt_count: 3 }),
    );
  });
});
