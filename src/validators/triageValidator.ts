import { z } from 'zod';

export const triageCategoryEnum = [
  'technical',
  'billing',
  'account',
  'feature_request',
  'general',
] as const;
export const triagePriorityEnum = ['low', 'medium', 'high', 'critical'] as const;
export const triageSentimentEnum = ['positive', 'neutral', 'frustrated', 'angry'] as const;
export const triageRoutingEnum = [
  'tier-1-support',
  'tier-2-support',
  'billing-team',
  'engineering',
] as const;

export const triageOutputSchema = z.object({
  category: z.enum(triageCategoryEnum),
  priority: z.enum(triagePriorityEnum),
  sentiment: z.enum(triageSentimentEnum),
  escalation_needed: z.boolean(),
  routing_target: z.enum(triageRoutingEnum),
  summary: z.string().min(1, 'summary must not be empty'),
});

export type TriageOutput = z.infer<typeof triageOutputSchema>;
