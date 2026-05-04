import { z } from 'zod';

export const createTicketSchema = z.object({
  subject: z.string().min(1, 'subject is required'),
  body: z.string().min(1, 'body is required'),
  customer_email: z.email('customer_email must be a valid email'),
  source: z.enum(['web', 'email', 'chat'], {
    error: () => ({ message: 'source must be one of: web, email, chat' }),
  }),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;
