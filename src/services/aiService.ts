import Groq from 'groq-sdk';
import {
  triageOutputSchema,
  triageCategoryEnum,
  triagePriorityEnum,
  triageSentimentEnum,
  triageRoutingEnum,
  type TriageOutput,
} from '../validators/triageValidator.ts';
import { resolutionOutputSchema, type ResolutionOutput } from '../validators/draftValidator.ts';

let client: Groq | null = null;

function getClient(): Groq {
  if (client) return client;
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY is not set');
  client = new Groq({ apiKey });
  return client;
}

function getModel(): string {
  const model = process.env.GROQ_MODEL;
  if (!model) throw new Error('GROQ_MODEL is not set');
  return model;
}

const TRIAGE_SYSTEM_PROMPT = `You are a support ticket triage assistant. Analyze the ticket and return a JSON object with exactly these 6 fields:

- category: one of [${triageCategoryEnum.join(', ')}]
- priority: one of [${triagePriorityEnum.join(', ')}]
- sentiment: one of [${triageSentimentEnum.join(', ')}]
- escalation_needed: boolean (true if the ticket needs human escalation, false otherwise)
- routing_target: one of [${triageRoutingEnum.join(', ')}]
- summary: a one or two sentence neutral summary of the issue

Return ONLY the JSON object. No markdown, no code fences, no commentary, no extra fields.`;

export interface TriageInput {
  subject: string;
  body: string;
}

export async function triageTicket(input: TriageInput): Promise<TriageOutput> {
  const response = await getClient().chat.completions.create({
    model: getModel(),
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: TRIAGE_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Subject: ${input.subject}\n\nBody:\n${input.body}`,
      },
    ],
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('Groq response did not contain a message');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(`Groq response was not valid JSON: ${content.slice(0, 200)}`);
  }

  const result = triageOutputSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Triage output failed validation: ${result.error.message}`);
  }
  return result.data;
}

const RESOLUTION_SYSTEM_PROMPT = `You are a support resolution drafter. Given a ticket and its triage analysis, produce a JSON object with EXACTLY these three fields:

- customer_response: a complete, ready-to-send reply email to the customer. Include greeting, empathy (especially if sentiment is "frustrated" or "angry"), specific guidance, and sign-off. Do NOT mention internal_note content here. Do NOT promise refunds, account changes, or other commitments unless clearly safe.
- internal_note: 1-3 sentences of context for the support agent — likely root cause, relevant background, or anything they should know before responding. This is private and never shown to the customer.
- recommended_actions: an array of 2-5 short concrete next steps the agent should take (e.g. "Check Redis session", "Verify rate-limit logs"). Plain strings, one action each.

Match tone to sentiment. Match urgency to priority. The internal_note and recommended_actions must be consistent with the triage assessment (category, priority, escalation_needed).

Return ONLY the JSON object. No markdown, no code fences, no commentary, no extra fields.`;

export interface DraftInput {
  subject: string;
  body: string;
  triage: TriageOutput;
}

export async function draftResolution(input: DraftInput): Promise<ResolutionOutput> {
  const userMessage = `TICKET
Subject: ${input.subject}

Body:
${input.body}

TRIAGE ANALYSIS
Category: ${input.triage.category}
Priority: ${input.triage.priority}
Sentiment: ${input.triage.sentiment}
Escalation needed: ${input.triage.escalation_needed}
Routing target: ${input.triage.routing_target}
Summary: ${input.triage.summary}`;

  const response = await getClient().chat.completions.create({
    model: getModel(),
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: RESOLUTION_SYSTEM_PROMPT },
      { role: 'user', content: userMessage },
    ],
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('Groq response did not contain a message');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error(`Groq response was not valid JSON: ${content.slice(0, 200)}`);
  }

  const result = resolutionOutputSchema.safeParse(parsed);
  if (!result.success) {
    throw new Error(`Resolution output failed validation: ${result.error.message}`);
  }
  return result.data;
}
