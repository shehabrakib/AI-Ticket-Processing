import { and, desc, eq } from 'drizzle-orm';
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

export async function findCompletedPhase(
  ticketId: string,
  phase: string,
): Promise<Phase | undefined> {
  const [row] = await db
    .select()
    .from(ticketPhases)
    .where(
      and(
        eq(ticketPhases.ticket_id, ticketId),
        eq(ticketPhases.phase, phase),
        eq(ticketPhases.status, 'completed'),
      ),
    )
    .limit(1);
  return row;
}

export async function findCompletedPhasesForTicket(ticketId: string): Promise<Phase[]> {
  return db
    .select()
    .from(ticketPhases)
    .where(and(eq(ticketPhases.ticket_id, ticketId), eq(ticketPhases.status, 'completed')))
    .orderBy(desc(ticketPhases.completed_at));
}

export async function findLatestCompletedPhase(
  ticketId: string,
  phase: string,
): Promise<Phase | undefined> {
  const [row] = await db
    .select()
    .from(ticketPhases)
    .where(
      and(
        eq(ticketPhases.ticket_id, ticketId),
        eq(ticketPhases.phase, phase),
        eq(ticketPhases.status, 'completed'),
      ),
    )
    .orderBy(desc(ticketPhases.completed_at))
    .limit(1);
  return row;
}
