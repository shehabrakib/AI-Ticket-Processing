import { eq } from 'drizzle-orm';
import { db } from '../db/connection.ts';
import { ticketPhases } from '../db/schema.ts';

export type NewPhase = typeof ticketPhases.$inferInsert;
export type Phase = typeof ticketPhases.$inferSelect;

export async function insertPhase(data: NewPhase): Promise<Phase> {
  const [phase] = await db.insert(ticketPhases).values(data).returning();
  return phase;
}

export async function updatePhase(
  id: string,
  data: Partial<Omit<NewPhase, 'id' | 'ticket_id' | 'phase'>>,
): Promise<void> {
  await db.update(ticketPhases).set(data).where(eq(ticketPhases.id, id));
}
