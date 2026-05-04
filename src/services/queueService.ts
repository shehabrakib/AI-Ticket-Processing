import { SendMessageCommand } from '@aws-sdk/client-sqs';
import { sqsClient } from '../queues/sqsClient.ts';
import { PHASE1_QUEUE_URL, PHASE2_QUEUE_URL, DLQ_URL } from '../queues/queueUrls.ts';

export async function sendToPhase1Queue(ticketId: string): Promise<void> {
  await sqsClient.send(
    new SendMessageCommand({
      QueueUrl: PHASE1_QUEUE_URL,
      MessageBody: JSON.stringify({ ticket_id: ticketId }),
    }),
  );
}

export async function sendToPhase2Queue(ticketId: string): Promise<void> {
  await sqsClient.send(
    new SendMessageCommand({
      QueueUrl: PHASE2_QUEUE_URL,
      MessageBody: JSON.stringify({ ticket_id: ticketId }),
    }),
  );
}

export async function sendToDLQ(ticketId: string): Promise<void> {
  await sqsClient.send(
    new SendMessageCommand({
      QueueUrl: DLQ_URL,
      MessageBody: JSON.stringify({ ticket_id: ticketId }),
    }),
  );
}
