#!/bin/bash

echo "Creating SQS queues in LocalStack..."

aws --profile localstack sqs create-queue --queue-name ticket-phase-1
aws --profile localstack sqs create-queue --queue-name ticket-phase-2
aws --profile localstack sqs create-queue --queue-name ticket-dlq

echo "Done. Queues created:"
aws --profile localstack sqs list-queues
