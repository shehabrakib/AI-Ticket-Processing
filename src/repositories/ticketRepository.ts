import { and, eq, sql } from 'drizzle-orm';
import { db } from '../db/connection.ts';
import { tickets } from '../db/schema.ts';

export type NewTicket = typeof tickets.$inferInsert;
export type Ticket = typeof tickets.$inferSelect;

export async function insertTicket(data: NewTicket): Promise<Ticket> {
  const [ticket] = await db.insert(tickets).values(data).returning();
  return ticket;
}

export async function findTicketById(id: string): Promise<Ticket | undefined> {
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, id));
  return ticket;
}

export async function updateTicketStatus(id: string, status: string): Promise<void> {
  await db.update(tickets).set({ status, updated_at: new Date() }).where(eq(tickets.id, id));
}

export async function listTickets(
  status?: string,
  page = 1,
  limit = 20,
): Promise<{ data: Ticket[]; total: number }> {
  const offset = (page - 1) * limit;

  const conditions = status
    ? and(eq(tickets.archived, false), eq(tickets.status, status))
    : eq(tickets.archived, false);

  const [data, countResult] = await Promise.all([
    db.select().from(tickets).where(conditions).limit(limit).offset(offset),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(tickets)
      .where(conditions),
  ]);

  return { data, total: countResult[0]?.count ?? 0 };
}
