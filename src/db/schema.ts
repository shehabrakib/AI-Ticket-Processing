import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

export const tickets = pgTable('tickets', {
  id: uuid('id').primaryKey(),
  subject: varchar('subject', { length: 255 }).notNull(),
  body: text('body').notNull(),
  customer_email: varchar('customer_email', { length: 255 }).notNull(),
  source: varchar('source', { length: 20 }).notNull(),
  status: varchar('status', { length: 30 }).notNull().default('pending'),
  archived: boolean('archived').notNull().default(false),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ticketPhases = pgTable('ticket_phases', {
  id: uuid('id').primaryKey(),
  ticket_id: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id),
  phase: varchar('phase', { length: 20 }).notNull(),
  status: varchar('status', { length: 30 }).notNull().default('pending'),
  output: jsonb('output'),
  attempt_count: integer('attempt_count').notNull().default(0),
  error_type: varchar('error_type', { length: 20 }),
  error_message: text('error_message'),
  started_at: timestamp('started_at', { withTimezone: true }),
  completed_at: timestamp('completed_at', { withTimezone: true }),
});

export const ticketEvents = pgTable('ticket_events', {
  id: uuid('id').primaryKey(),
  ticket_id: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id),
  phase: varchar('phase', { length: 20 }),
  event_type: varchar('event_type', { length: 64 }).notNull(),
  metadata: jsonb('metadata'),
  created_at: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
