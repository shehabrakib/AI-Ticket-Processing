import { z } from 'zod';

export const resolutionOutputSchema = z.object({
  customer_response: z.string().min(1, 'customer_response must not be empty'),
  internal_note: z.string().min(1, 'internal_note must not be empty'),
  recommended_actions: z
    .array(z.string().min(1))
    .min(1, 'recommended_actions must contain at least one item'),
});

export type ResolutionOutput = z.infer<typeof resolutionOutputSchema>;
