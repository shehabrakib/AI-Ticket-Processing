#!/bin/bash
set -e

echo "Creating SQS queues in LocalStack..."

aws --profile localstack sqs create-queue --queue-name ticket-phase-1 >/dev/null
aws --profile localstack sqs create-queue --queue-name ticket-phase-2 >/dev/null
aws --profile localstack sqs create-queue --queue-name ticket-dlq >/dev/null

DLQ_ARN="arn:aws:sqs:us-east-1:000000000000:ticket-dlq"
REDRIVE_POLICY="{\"deadLetterTargetArn\":\"$DLQ_ARN\",\"maxReceiveCount\":\"3\"}"

echo "Configuring redrive policy on source queues..."

aws --profile localstack sqs set-queue-attributes \
  --queue-url http://localhost:4566/000000000000/ticket-phase-1 \
  --attributes "VisibilityTimeout=60,RedrivePolicy=$REDRIVE_POLICY"

aws --profile localstack sqs set-queue-attributes \
  --queue-url http://localhost:4566/000000000000/ticket-phase-2 \
  --attributes "VisibilityTimeout=60,RedrivePolicy=$REDRIVE_POLICY"

echo "Done. Queues:"
aws --profile localstack sqs list-queues
