// Drizzle schema for the Cold Call Dialer.
//
// companies: Brian's cold-call list (seeded once from his Dental Supply USA
// HubSpot company list; kept live afterwards by his edits and HubSpot syncs).
// call_logs: one row per logged call outcome.
// email_logs: one row per email opened/sent from the dialer to a company.
// bounced_emails: returned/undeliverable addresses (normalized email is
// the key) excluded from every Send All queue. Restored on HubSpot sync
// from [dialer-bounced:<email>:<ISO>] notes, so the exclusion survives
// redeploys; the companies themselves stay on the call list untouched.
// settings: small key/value store (HubSpot token, last sync time).

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const COMPANY_STATUSES = [
  "new",
  "called",
  "callback",
  "interested",
  "not_interested",
  "do_not_call",
] as const;

export const CALL_OUTCOMES = [
  "spoke",
  "no_answer",
  "voicemail",
  "interested",
  "not_interested",
  "callback",
  "wrong_number",
  "do_not_call",
] as const;

export const companies = sqliteTable("companies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  hubspotId: text("hubspot_id"),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  zip: text("zip").notNull().default(""),
  phone: text("phone").notNull(),
  dentist: text("dentist").notNull().default(""),
  specialty: text("specialty").notNull().default(""),
  email: text("email").notNull().default(""),
  status: text("status", { enum: COMPANY_STATUSES }).notNull().default("new"),
  lastCalledAt: integer("last_called_at"),
  // Skip button: Brian deferred this practice without logging a call
  // or note; it stays "new" and sorts after un-skipped queue entries,
  // so it comes back later. Cleared when a call is logged.
  skippedAt: integer("skipped_at"),
  createdAt: integer("created_at").notNull(),
});

export const callLogs = sqliteTable("call_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  companyId: integer("company_id")
    .notNull()
    .references(() => companies.id),
  outcome: text("outcome", { enum: CALL_OUTCOMES }).notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const emailLogs = sqliteTable("email_logs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  companyId: integer("company_id")
    .notNull()
    .references(() => companies.id),
  subject: text("subject").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const reminders = sqliteTable("reminders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  companyId: integer("company_id").notNull().references(() => companies.id),
  dueAt: integer("due_at").notNull(),
  contact: text("contact").notNull().default(""),
  note: text("note").notNull().default(""),
  doneAt: integer("done_at"),
  createdAt: integer("created_at").notNull(),
});

export const bouncedEmails = sqliteTable("bounced_emails", {
  email: text("email").primaryKey(),
  bouncedAt: integer("bounced_at"),
  hubspotCompanyId: text("hubspot_company_id"),
  hubspotNoteId: text("hubspot_note_id"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
