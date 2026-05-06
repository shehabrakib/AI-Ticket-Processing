import { ReceiveMessageCommand, DeleteMessageCommand, type Message } from '@aws-sdk/client-sqs';
import { sqsClient } from '../queues/sqsClient.ts';
import { PHASE2_QUEUE_URL } from '../queues/queueUrls.ts';
import { findTicketById, updateTicketStatus } from '../repositories/ticketRepository.ts';
import {
  insertPhase,
  updatePhase,
  findCompletedPhase,
  findLatestCompletedPhase,
} from '../repositories/phaseRepository.ts';
import { draftResolution } from '../services/aiService.ts';
import { triageOutputSchema } from '../validators/triageValidator.ts';
import { logger } from '../utils/logger.ts';

let running = true;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function receiveOne(): Promise<Message | null> {
  const result = await sqsClient.send(
    new ReceiveMessageCommand({
      QueueUrl: PHASE2_QUEUE_URL,
      MaxNumberOfMessages: 1,
      WaitTimeSeconds: 20,
    }),
  );
  return result.Messages?.[0] ?? null;
}

async function deleteMessage(receiptHandle: string): Promise<void> {
  await sqsClient.send(
    new DeleteMessageCommand({
      QueueUrl: PHASE2_QUEUE_URL,
      ReceiptHandle: receiptHandle,
    }),
  );
}

function hasTicketId(value: unknown): value is { ticket_id: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'ticket_id' in value &&
    typeof value.ticket_id === 'string'
  );
}

function parseTicketId(body: string | undefined): string | null {
  if (!body) return null;
  try {
    const parsed: unknown = JSON.parse(body);
    return hasTicketId(parsed) ? parsed.ticket_id : null;
  } catch {
    return null;
  }
}

export async function processMessage(message: Message): Promise<void> {
  const ticketId = parseTicketId(message.Body);
  if (!ticketId) {
    logger.warn({ event: 'phase2_invalid_message', body: message.Body });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const existing = await findCompletedPhase(ticketId, 'resolution');
  if (existing) {
    logger.info({ event: 'phase2_already_completed', ticket_id: ticketId });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const ticket = await findTicketById(ticketId);
  if (!ticket) {
    logger.warn({ event: 'phase2_ticket_not_found', ticket_id: ticketId });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const triagePhase = await findLatestCompletedPhase(ticketId, 'triage');
  if (!triagePhase) {
    logger.warn({ event: 'phase2_triage_not_found', ticket_id: ticketId });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const triageParsed = triageOutputSchema.safeParse(triagePhase.output);
  if (!triageParsed.success) {
    logger.error({
      event: 'phase2_triage_output_invalid',
      ticket_id: ticketId,
      error: triageParsed.error.message,
    });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const phase = await insertPhase({
    id: crypto.randomUUID(),
    ticket_id: ticketId,
    phase: 'resolution',
    status: 'running',
    attempt_count: 1,
    started_at: new Date(),
  });

  logger.info({ event: 'phase_started', phase: 'resolution', ticket_id: ticketId });

  try {
    const startedAt = Date.now();
    const draft = await draftResolution({
      subject: ticket.subject,
      body: ticket.body,
      triage: triageParsed.data,
    });
    const durationMs = Date.now() - startedAt;

    await updatePhase(phase.id, {
      status: 'completed',
      output: draft,
      completed_at: new Date(),
    });

    await updateTicketStatus(ticketId, 'completed');

    logger.info({
      event: 'phase_completed',
      phase: 'resolution',
      ticket_id: ticketId,
      duration_ms: durationMs,
    });

    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
  } catch (err) {
    await updatePhase(phase.id, {
      status: 'failed',
      error_message: err instanceof Error ? err.message : String(err),
      completed_at: new Date(),
    });
    logger.error({
      event: 'phase_failed',
      phase: 'resolution',
      ticket_id: ticketId,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function start(): Promise<void> {
  logger.info({ event: 'phase2_worker_started' });
  while (running) {
    try {
      const message = await receiveOne();
      if (message) await processMessage(message);
    } catch (err) {
      logger.error({
        event: 'phase2_loop_error',
        error: err instanceof Error ? err.message : String(err),
      });
      await sleep(1000);
    }
  }
  logger.info({ event: 'phase2_worker_stopped' });
}

export function stop(): void {
  running = false;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((err) => {
    logger.error({
      event: 'phase2_worker_crashed',
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
