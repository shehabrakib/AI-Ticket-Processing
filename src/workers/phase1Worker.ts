import { ReceiveMessageCommand, DeleteMessageCommand, type Message } from '@aws-sdk/client-sqs';
import { sqsClient } from '../queues/sqsClient.ts';
import { PHASE1_QUEUE_URL } from '../queues/queueUrls.ts';
import { findTicketById, updateTicketStatus } from '../repositories/ticketRepository.ts';
import { insertPhase, updatePhase } from '../repositories/phaseRepository.ts';
import { sendToPhase2Queue } from '../services/queueService.ts';
import { triageTicket } from '../services/aiService.ts';
import { logger } from '../utils/logger.ts';

let running = true;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function receiveOne(): Promise<Message | null> {
  const result = await sqsClient.send(
    new ReceiveMessageCommand({
      QueueUrl: PHASE1_QUEUE_URL,
      MaxNumberOfMessages: 1,
      WaitTimeSeconds: 20,
    }),
  );
  return result.Messages?.[0] ?? null;
}

async function deleteMessage(receiptHandle: string): Promise<void> {
  await sqsClient.send(
    new DeleteMessageCommand({
      QueueUrl: PHASE1_QUEUE_URL,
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
    logger.warn({ event: 'phase1_invalid_message', body: message.Body });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  const ticket = await findTicketById(ticketId);
  if (!ticket) {
    logger.warn({ event: 'phase1_ticket_not_found', ticket_id: ticketId });
    if (message.ReceiptHandle) await deleteMessage(message.ReceiptHandle);
    return;
  }

  await updateTicketStatus(ticketId, 'processing');

  const phase = await insertPhase({
    id: crypto.randomUUID(),
    ticket_id: ticketId,
    phase: 'triage',
    status: 'running',
    attempt_count: 1,
    started_at: new Date(),
  });

  logger.info({ event: 'phase_started', phase: 'triage', ticket_id: ticketId });

  try {
    const startedAt = Date.now();
    const triage = await triageTicket({ subject: ticket.subject, body: ticket.body });
    const durationMs = Date.now() - startedAt;

    await updatePhase(phase.id, {
      status: 'completed',
      output: triage,
      completed_at: new Date(),
    });

    await sendToPhase2Queue(ticketId);

    logger.info({
      event: 'phase_completed',
      phase: 'triage',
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
      phase: 'triage',
      ticket_id: ticketId,
      error: err instanceof Error ? err.message : String(err),
    });
    // Don't delete the SQS message — let visibility timeout redeliver.
    throw err;
  }
}

export async function start(): Promise<void> {
  logger.info({ event: 'phase1_worker_started' });
  while (running) {
    try {
      const message = await receiveOne();
      if (message) await processMessage(message);
    } catch (err) {
      logger.error({
        event: 'phase1_loop_error',
        error: err instanceof Error ? err.message : String(err),
      });
      await sleep(1000);
    }
  }
  logger.info({ event: 'phase1_worker_stopped' });
}

export function stop(): void {
  running = false;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((err) => {
    logger.error({
      event: 'phase1_worker_crashed',
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  });
}
