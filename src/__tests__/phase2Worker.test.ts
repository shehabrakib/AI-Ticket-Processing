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
  findCompletedPhase: vi.fn(),
  findLatestCompletedPhase: vi.fn(),
}));

vi.mock('../services/aiService.ts', () => ({
  draftResolution: vi.fn(),
}));

vi.mock('../queues/sqsClient.ts', () => ({
  sqsClient: { send: vi.fn(async () => ({})) },
}));

vi.mock('../queues/queueUrls.ts', () => ({
  PHASE1_QUEUE_URL: 'http://localhost:4566/000000000000/ticket-phase-1',
  PHASE2_QUEUE_URL: 'http://localhost:4566/000000000000/ticket-phase-2',
  DLQ_URL: 'http://localhost:4566/000000000000/ticket-dlq',
}));

const { processMessage } = await import('../workers/phase2Worker.ts');
const ticketRepo = await import('../repositories/ticketRepository.ts');
const phaseRepo = await import('../repositories/phaseRepository.ts');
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

const validResolutionOutput = {
  customer_response: 'Hi, sorry to hear about your login trouble. Please try clearing cookies.',
  internal_note: 'Likely cache issue post-deploy. Verify session in Redis.',
  recommended_actions: ['Verify Redis session', 'Check rate-limit logs'],
};

const sampleTicket = {
  id: 'abc-123',
  subject: 'Login broken',
  body: 'I cannot log in.',
  customer_email: 'user@example.com',
  source: 'web',
  status: 'processing',
  archived: false,
  created_at: new Date(),
  updated_at: new Date(),
};

const sampleTriagePhase = {
  id: 'triage-1',
  ticket_id: 'abc-123',
  phase: 'triage',
  status: 'completed',
  output: validTriageOutput,
  attempt_count: 1,
  error_type: null,
  error_message: null,
  started_at: new Date(),
  completed_at: new Date(),
};

function makeMessage(body: unknown, receiveCount = 1, receiptHandle = 'rh-1'): Message {
  return {
    MessageId: 'm-1',
    ReceiptHandle: receiptHandle,
    Body: typeof body === 'string' ? body : JSON.stringify(body),
    Attributes: { ApproximateReceiveCount: String(receiveCount) },
  };
}

describe('phase2Worker.processMessage', () => {
  it('runs the full happy path: draft → completed → ticket completed → SQS delete', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce(undefined);
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findLatestCompletedPhase).mockResolvedValueOnce(sampleTriagePhase);
    vi.mocked(aiService.draftResolution).mockResolvedValueOnce(validResolutionOutput);

    await processMessage(makeMessage({ ticket_id: 'abc-123' }));

    expect(phaseRepo.insertPhase).toHaveBeenCalledWith(
      expect.objectContaining({
        ticket_id: 'abc-123',
        phase: 'resolution',
        status: 'running',
        attempt_count: 1,
      }),
    );
    expect(aiService.draftResolution).toHaveBeenCalledWith({
      subject: 'Login broken',
      body: 'I cannot log in.',
      triage: validTriageOutput,
    });
    expect(phaseRepo.updatePhase).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ status: 'completed', output: validResolutionOutput }),
    );
    expect(ticketRepo.updateTicketStatus).toHaveBeenCalledWith('abc-123', 'completed');
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('skips work and deletes the message when a completed resolution already exists', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce({
      ...sampleTriagePhase,
      phase: 'resolution',
      output: validResolutionOutput,
    });

    await processMessage(makeMessage({ ticket_id: 'abc-123' }));

    expect(ticketRepo.findTicketById).not.toHaveBeenCalled();
    expect(aiService.draftResolution).not.toHaveBeenCalled();
    expect(phaseRepo.insertPhase).not.toHaveBeenCalled();
    expect(ticketRepo.updateTicketStatus).not.toHaveBeenCalled();
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('deletes the message and skips processing when malformed JSON', async () => {
    await processMessage(makeMessage('not-json-at-all'));

    expect(phaseRepo.findCompletedPhase).not.toHaveBeenCalled();
    expect(aiService.draftResolution).not.toHaveBeenCalled();
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('records a missing_dependency phase row and marks ticket failed when triage is missing', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce(undefined);
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findLatestCompletedPhase).mockResolvedValueOnce(undefined);

    await processMessage(makeMessage({ ticket_id: 'abc-123' }));

    expect(aiService.draftResolution).not.toHaveBeenCalled();
    expect(phaseRepo.insertPhase).toHaveBeenCalledWith(
      expect.objectContaining({
        ticket_id: 'abc-123',
        phase: 'resolution',
        status: 'failed',
        error_type: 'missing_dependency',
      }),
    );
    expect(ticketRepo.updateTicketStatus).toHaveBeenCalledWith('abc-123', 'failed');
    expect(sqs.sqsClient.send).toHaveBeenCalledWith(expect.any(DeleteMessageCommand));
  });

  it('marks the phase failed, rethrows, and does NOT delete when AI fails', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce(undefined);
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findLatestCompletedPhase).mockResolvedValueOnce(sampleTriagePhase);
    vi.mocked(aiService.draftResolution).mockRejectedValueOnce(new Error('Groq 429'));

    await expect(processMessage(makeMessage({ ticket_id: 'abc-123' }))).rejects.toThrow(
      'Groq 429',
    );

    expect(phaseRepo.updatePhase).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        status: 'failed',
        error_type: 'ai_failure',
        error_message: 'Groq 429',
      }),
    );
    expect(ticketRepo.updateTicketStatus).not.toHaveBeenCalled();

    const deleteCalls = vi
      .mocked(sqs.sqsClient.send)
      .mock.calls.filter(([cmd]) => cmd instanceof DeleteMessageCommand);
    expect(deleteCalls).toHaveLength(0);
  });

  it('does NOT mark the ticket failed when AI fails on attempts before the cap', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce(undefined);
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findLatestCompletedPhase).mockResolvedValueOnce(sampleTriagePhase);
    vi.mocked(aiService.draftResolution).mockRejectedValueOnce(new Error('Groq 500'));

    await expect(
      processMessage(makeMessage({ ticket_id: 'abc-123' }, 2)),
    ).rejects.toThrow('Groq 500');

    const failedCalls = vi
      .mocked(ticketRepo.updateTicketStatus)
      .mock.calls.filter(([, status]) => status === 'failed');
    expect(failedCalls).toHaveLength(0);
  });

  it('marks ticket failed when AI fails on the final attempt (receiveCount=3)', async () => {
    vi.mocked(phaseRepo.findCompletedPhase).mockResolvedValueOnce(undefined);
    vi.mocked(ticketRepo.findTicketById).mockResolvedValueOnce(sampleTicket);
    vi.mocked(phaseRepo.findLatestCompletedPhase).mockResolvedValueOnce(sampleTriagePhase);
    vi.mocked(aiService.draftResolution).mockRejectedValueOnce(new Error('Groq down'));

    await expect(
      processMessage(makeMessage({ ticket_id: 'abc-123' }, 3)),
    ).rejects.toThrow('Groq down');

    expect(ticketRepo.updateTicketStatus).toHaveBeenCalledWith('abc-123', 'failed');
    expect(phaseRepo.insertPhase).toHaveBeenCalledWith(
      expect.objectContaining({ attempt_count: 3 }),
    );
  });
});
