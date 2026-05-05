import Groq from 'groq-sdk';
import {
  triageOutputSchema,
  triageCategoryEnum,
  triagePriorityEnum,
  triageSentimentEnum,
  triageRoutingEnum,
  type TriageOutput,
} from '../validators/triageValidator.ts';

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
