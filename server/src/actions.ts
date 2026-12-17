// Actions for the Cold Call Dialer.
//
// Data model: `companies` is Brian's cold-call list, seeded once from the
// same 575 Dental Supply USA companies he imported into HubSpot (see
// seed-companies.ts). `call_logs` records every logged call outcome.
// HubSpot live sync is token-gated: until Brian pastes a private-app token
// in the app, syncHubSpot reports `not_connected` honestly and the seeded
// list (identical to what's in his HubSpot) is what he dials from.

import { defineAction, z, type ActionsModule, type Ctx } from "./sdk";
import { asc, desc, eq, isNull } from "drizzle-orm";
import * as schema from "./schema";
import { SEED_COMPANIES } from "./seed-companies";

const statusEnum = z.enum([
  "new",
  "called",
  "callback",
  "interested",
  "not_interested",
  "do_not_call",
]);

const outcomeEnum = z.enum([
  "spoke",
  "no_answer",
  "voicemail",
  "interested",
  "not_interested",
  "callback",
  "wrong_number",
  "do_not_call",
]);

const companyShape = z.object({
  id: z.number(),
  name: z.string(),
  address: z.string(),
  city: z.string(),
  state: z.string(),
  zip: z.string(),
  phone: z.string(),
  dentist: z.string(),
  specialty: z.string(),
  email: z.string(),
  status: statusEnum,
  lastCalledAt: z.string().nullable(),
  callCount: z.number(),
  lastOutcome: outcomeEnum.nullable(),
  emailCount: z.number(),
  lastEmailedAt: z.string().nullable(),
  queueEligible: z.boolean(),
  alreadyContacted: z.boolean(),
});

const reminderShape = z.object({
  id: z.number(),
  companyId: z.number(),
  companyName: z.string(),
  phone: z.string(),
  city: z.string(),
  dueAt: z.string(),
  contact: z.string(),
  note: z.string(),
  createdAt: z.string(),
});

const dialerResponse = z.object({
  companies: z.array(companyShape),
  reminders: z.array(reminderShape),
  stats: z.object({
    total: z.number(),
    remaining: z.number(),
    calledToday: z.number(),
    callbacks: z.number(),
    interested: z.number(),
    emailedToday: z.number(),
    withEmail: z.number(),
    dueReminders: z.number(),
    upcomingReminders: z.number(),
  }),
  hubspot: z.object({
    connected: z.boolean(),
    lastSyncedAt: z.string().nullable(),
  }),
});

const okResponse = z.object({ ok: z.literal(true) });

const syncResponse = z.object({
  status: z.enum(["ok", "not_connected", "error"]),
  message: z.string(),
  upserted: z.number(),
});

const testSyncResponse = z.object({
  status: z.enum(["ok", "not_connected", "error"]),
  message: z.string(),
  companiesInHubSpot: z.number().nullable(),
  noteTest: z.enum(["passed", "failed", "skipped"]),
  lastSyncedAt: z.string().nullable(),
});

// Outcome -> company status after logging a call with that outcome.
const OUTCOME_TO_STATUS: Record<
  z.infer<typeof outcomeEnum>,
  z.infer<typeof statusEnum>
> = {
  spoke: "called",
  no_answer: "called",
  voicemail: "called",
  interested: "interested",
  not_interested: "not_interested",
  callback: "callback",
  wrong_number: "called",
  do_not_call: "do_not_call",
};

function digits(phone: string): string {
  return phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
}

// --- Practice identity grouping (duplicate-proof queue) ---
// Same practice can exist as seed + HubSpot rows with variant name,
// address, phone, or email (e.g. Alice P. Moran / Wright Perio, same
// phone+address; Amir Mozafari / Talega). Union rows sharing normalized
// phone, email, name, street address+city, or a strong name-token match
// in the same city. If ANY variant was called/emailed/callback/etc.,
// the whole group leaves the to-call queue. Untouched groups queue
// exactly one representative. Nothing is deleted.
type IdentityRow = {
  id: number; name: string; address: string; city: string;
  phone: string; email: string; dentist?: string;
};
const NAME_STOP = new Set(["dental","dentistry","dentist","dds","dmd","apc","inc","llc","corp","corporation","group","center","centre","clinic","office","family","cosmetic","general","periodontics","periodontist","implants","implant","orthodontics","endodontics","oral","surgery","care","studio","associates","and","the","of","dr","doctor"]);
function normText(s: string): string {
  return s.toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g," ").trim().replace(/\s+/g," ");
}
function nameTokens(s: string): string[] {
  return normText(s).split(" ").filter((t) => t.length > 1 && !NAME_STOP.has(t));
}
function normName(s: string): string { return nameTokens(s).join(" "); }
function normAddress(s: string): string {
  const t = normText(s)
    .replace(/\b(suite|ste|unit|apt|#)\s*[a-z0-9-]+\b/g, " ")
    .replace(/\b(street|st)\b/g, "st").replace(/\b(avenue|ave)\b/g, "ave")
    .replace(/\b(boulevard|blvd)\b/g, "blvd").replace(/\b(parkway|pkwy)\b/g, "pkwy")
    .replace(/\b(road|rd)\b/g, "rd").replace(/\b(drive|dr)\b/g, "dr")
    .replace(/\b(lane|ln)\b/g, "ln").replace(/\b(court|ct)\b/g, "ct")
    .replace(/\s+/g, " ").trim();
  // Street number + street name only (drop trailing city/state/zip text).
  const m = t.match(/^(\d+)\s+([a-z0-9 ]+?)(?:\s+(?:st|ave|blvd|pkwy|rd|dr|ln|ct|way|pl|hwy)\b|$)/);
  return m ? `${m[1]} ${(m[2] ?? "").trim()}` : t;
}
function identityKeys(c: IdentityRow): string[] {
  // Composite keys only: a shared central phone/email or shared
  // building address alone must not chain distinct practices into
  // one group and drop them from Brian's queue.
  const keys: string[] = [];
  const p = digits(c.phone), e = c.email.trim().toLowerCase();
  const n = normName(c.name), a = normAddress(c.address), city = normText(c.city);
  if (n) keys.push(`name:${n}`);
  if (p.length >= 7 && a && /\d/.test(a)) keys.push(`phoneaddr:${p}|${a}`);
  if (p.length >= 7 && e.includes("@")) keys.push(`phoneemail:${p}|${e}`);
  if (e.includes("@") && a && /\d/.test(a)) keys.push(`emailaddr:${e}|${a}`);
  if (p.length >= 7 && n) keys.push(`phonename:${p}|${n}`);
  if (e.includes("@") && n) keys.push(`emailname:${e}|${n}`);
  if (a && /\d/.test(a) && city && n) keys.push(`addrname:${a}|${city}|${n}`);
  return keys;
}
function strongNameMatch(a: IdentityRow, b: IdentityRow): boolean {
  if (normText(a.city) !== normText(b.city) || !a.city) return false;
  const ta = new Set(nameTokens(a.name)), tb = new Set(nameTokens(b.name));
  if (!ta.size || !tb.size) return false;
  const shared = [...ta].filter((t) => tb.has(t));
  // e.g. "Alice Moran Periodontics" vs "Alice P Moran": 2 shared
  // distinctive tokens covering most of the shorter name.
  const corroborated =
    (digits(a.phone).length >= 7 && digits(a.phone) === digits(b.phone)) ||
    (a.email.includes("@") && a.email.toLowerCase() === b.email.toLowerCase()) ||
    (normAddress(a.address) !== "" && normAddress(a.address) === normAddress(b.address));
  return corroborated && shared.length >= 2 && shared.length >= Math.min(ta.size, tb.size) - 1;
}
function groupPractices<T extends IdentityRow>(rows: T[]): Map<number, T[]> {
  const parent = new Map<number, number>(rows.map((r) => [r.id, r.id]));
  const find = (x: number): number => {
    let r = x; while (parent.get(r) !== r) r = parent.get(r) as number;
    let y = x; while (parent.get(y) !== r) { const n = parent.get(y) as number; parent.set(y, r); y = n; }
    return r;
  };
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const byKey = new Map<string, number>();
  for (const r of rows) for (const k of identityKeys(r)) {
    const prev = byKey.get(k); if (prev != null) union(prev, r.id); else byKey.set(k, r.id);
  }
  // Strong name-token variants in same city (bounded: bucket by city).
  const byCity = new Map<string, T[]>();
  for (const r of rows) { const c = normText(r.city); if (c) byCity.set(c, [...(byCity.get(c) ?? []), r]); }
  for (const bucket of byCity.values())
    for (let i = 0; i < bucket.length; i++)
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i], b = bucket[j];
        if (a && b && find(a.id) !== find(b.id) && strongNameMatch(a, b)) union(a.id, b.id);
      }
  const groups = new Map<number, T[]>();
  for (const r of rows) { const root = find(r.id); groups.set(root, [...(groups.get(root) ?? []), r]); }
  return groups;
}
// Score a HubSpot company against a local row for sync merging.
function identityScore(
  hs: { name: string; phone: string; address: string; city: string; email: string },
  local: IdentityRow,
): number {
  let s = 0;
  if (normName(hs.name) && normName(hs.name) === normName(local.name)) s += 50;
  else if (strongNameMatch(hs as IdentityRow, local)) s += 30;
  if (digits(hs.phone).length >= 7 && digits(hs.phone) === digits(local.phone)) s += 40;
  if (hs.email.includes("@") && hs.email.toLowerCase() === local.email.trim().toLowerCase()) s += 40;
  if (normAddress(hs.address) && normAddress(hs.address) === normAddress(local.address)) s += 30;
  if (normText(hs.city) && normText(hs.city) === normText(local.city)) s += 5;
  return s;
}

// Duplicate key: same practice name + same phone + same street address
// (all normalized) counts as the same prospect.
function dupeKey(name: string, phone: string, address: string): string {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  return `${norm(name)}|${digits(phone)}|${norm(address)}`;
}

const prospectInput = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(7).max(30),
  address: z.string().trim().max(300).default(""),
  city: z.string().trim().max(80).default(""),
  state: z.string().trim().max(80).default(""),
  zip: z.string().trim().max(20).default(""),
  dentist: z.string().trim().max(200).default(""),
  specialty: z.string().trim().max(120).default(""),
  email: z.string().trim().max(200).default(""),
});

const addCompanyResponse = z.object({
  status: z.enum(["added", "duplicate"]),
  id: z.number().nullable(),
  message: z.string(),
});

// Best-effort live push to HubSpot. These run only when Brian has saved a
// private-app token in the app; every failure is swallowed so a HubSpot
// hiccup never blocks logging a call or adding a prospect locally.
async function hubspotPushCompany(
  token: string,
  fields: {
    name: string;
    phone: string;
    address: string;
    city: string;
    state: string;
    zip: string;
  },
): Promise<string | null> {
  try {
    const res = await fetch("https://api.hubapi.com/crm/v3/objects/companies", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: {
          name: fields.name,
          phone: fields.phone,
          address: fields.address,
          city: fields.city,
          state: fields.state,
          zip: fields.zip,
        },
      }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string };
    return body.id ?? null;
  } catch {
    return null;
  }
}

async function hubspotFindCompanyId(
  token: string,
  name: string,
  phone: string,
): Promise<string | null> {
  // Fallback for a company logged before its first HubSpot sync set
  // hubspot_id: find it in HubSpot by name, confirm by phone digits.
  try {
    const res = await fetch(
      "https://api.hubapi.com/crm/v3/objects/companies/search",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          filterGroups: [
            {
              filters: [
                {
                  propertyName: "name",
                  operator: "CONTAINS_TOKEN",
                  value: name,
                },
              ],
            },
          ],
          properties: ["name", "phone"],
          limit: 10,
        }),
      },
    );
    if (!res.ok) {
      console.error(
        `[dialer] HubSpot company lookup failed: ${res.status} ${await res.text()}`,
      );
      return null;
    }
    const body = (await res.json()) as {
      results?: Array<{
        id: string;
        properties?: Record<string, string | null>;
      }>;
    };
    const results = body.results ?? [];
    const byPhone = results.find(
      (r) => digits(r.properties?.phone ?? "") === digits(phone),
    );
    return (byPhone ?? (results.length === 1 ? results[0] : undefined))?.id ?? null;
  } catch (err) {
    console.error("[dialer] HubSpot company lookup error:", err);
    return null;
  }
}

async function hubspotPushCallNote(
  token: string,
  hubspotCompanyId: string,
  outcome: string,
  note: string,
): Promise<boolean> {
  try {
    // Structured tags let a fresh dialer database (Northflank redeploy
    // wipes it, no volume) rebuild called/interested/callback status and
    // reminders from HubSpot notes on sync, so already-called prospects
    // never come back as to-call. The service key has no schema scope,
    // so custom dialer_* properties cannot be created; notes are the
    // durable store.
    const status = (OUTCOME_TO_STATUS as Record<string, string>)[outcome];
    const bodyText =
      `Cold call logged from the dialer — outcome: ${outcome}` +
      (note ? ` — ${note}` : "") +
      (status ? ` [dialer-status:${status}]` : "");
    const res = await fetch("https://api.hubapi.com/crm/v3/objects/notes", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        properties: {
          hs_note_body: bodyText,
          // Required by HubSpot's Notes API; without it the create is
          // rejected and (previously) silently swallowed.
          hs_timestamp: Date.now(),
        },
        associations: [
          {
            to: { id: hubspotCompanyId },
            types: [
              {
                associationCategory: "HUBSPOT_DEFINED",
                associationTypeId: 190, // note -> company
              },
            ],
          },
        ],
      }),
    });
    if (!res.ok) {
      console.error(
        `[dialer] HubSpot note push failed: ${res.status} ${await res.text()}`,
      );
      return false;
    }
    return true;
  } catch (err) {
    // Best-effort only; the local call log is the source of truth here.
    console.error("[dialer] HubSpot note push error:", err);
    return false;
  }
}

// Resolve the HubSpot company id (stored, or looked up + stored), then
// push the outcome note. Used by logCall and logEmail.
async function hubspotPushOutcome(
  ctx: Ctx,
  token: string,
  companyId: number,
  outcome: string,
  note: string,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({
      hubspotId: schema.companies.hubspotId,
      name: schema.companies.name,
      phone: schema.companies.phone,
    })
    .from(schema.companies)
    .where(eq(schema.companies.id, companyId))
    .limit(1);
  const row = rows[0];
  if (!row) return;
  let hsId = row.hubspotId;
  if (!hsId) {
    hsId = await hubspotFindCompanyId(token, row.name, row.phone);
    if (hsId) {
      await db
        .update(schema.companies)
        .set({ hubspotId: hsId })
        .where(eq(schema.companies.id, companyId));
    }
  }
  if (hsId) {
    await hubspotPushCallNote(token, hsId, outcome, note);
  } else {
    console.error(
      `[dialer] HubSpot note skipped: no HubSpot match for ${row.name}`,
    );
  }
}


// Push one structured email note to HubSpot. The [dialer-emailed:<ISO>]
// tag is what lets Sync rebuild email logs / emailed counts / Recent
// emails after a no-volume redeploy wipes the dialer database — the same
// durable-store trick call statuses and reminders already use. Before
// this, bulk email logs never reached HubSpot at all and single-email
// notes carried no tag the restore understood, so emailed history
// vanished on every update while calls came back.
// Brian wants a COPY of every email he sends through Gmail in HubSpot,
// on each recipient company — subject, body, date, recipient — for
// single emails and every blast/BCC recipient. The service key can
// create email engagements (verified), so each send writes one email
// engagement per company (associationTypeId 186 email -> company) with
// the full copy, plus the structured [dialer-emailed:<ISO>] tag in the
// text. Scope limit, verified: the key can CREATE email engagements
// but cannot READ them back (403, needs sales-email-read), so each send
// ALSO writes the tagged note — notes are readable and are what Sync
// restores emailed status from. Copy for Brian, tag for the dialer.
const CATALOG_ATTACHMENTS = [
  "Dental Supply USA sp - AlloBone Plus Special Pricing.pdf",
  "Dental Supply USA Catalog full 2026.pdf",
  "Implant-catalog.pdf",
];

function emailCopyText(subject: string, body: string, recipient: string, sentAtMs: number): string {
  return [
    `To: ${recipient}`,
    `Subject: ${subject}`,
    `Date: ${new Date(sentAtMs).toISOString()}`,
    `Attachments: ${CATALOG_ATTACHMENTS.join(", ")}`,
    ``,
    body.trim(),
    ``,
    `[dialer-emailed:${new Date(sentAtMs).toISOString()}]`,
  ].join("\n");
}

function emailEngagementInput(hsId: string, subject: string, body: string, recipient: string, sentAtMs: number) {
  return {
    properties: {
      hs_timestamp: sentAtMs,
      hs_email_direction: "EMAIL",
      hs_email_status: "SENT",
      hs_email_subject: subject,
      hs_email_text: emailCopyText(subject, body, recipient, sentAtMs),
      hs_email_from_email: "opie105121@gmail.com",
      hs_email_to_email: recipient,
    },
    associations: [{ to: { id: hsId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 186 }] }],
  };
}

async function hubspotResolveCompanyId(
  ctx: Ctx, token: string, companyId: number,
): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select({ hubspotId: schema.companies.hubspotId, name: schema.companies.name, phone: schema.companies.phone })
    .from(schema.companies)
    .where(eq(schema.companies.id, companyId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.hubspotId) return row.hubspotId;
  const hsId = await hubspotFindCompanyId(token, row.name, row.phone);
  if (hsId) {
    await db.update(schema.companies).set({ hubspotId: hsId })
      .where(eq(schema.companies.id, companyId));
  }
  return hsId;
}

async function hubspotPushEmailNote(
  ctx: Ctx, token: string, companyId: number, subject: string, sentAtMs: number, body = "",
): Promise<boolean> {
  const hsId = await hubspotResolveCompanyId(ctx, token, companyId);
  if (!hsId) {
    console.error(`[dialer] HubSpot email note skipped: no HubSpot match for company ${companyId}`);
    return false;
  }
  const db2 = ctx.db<typeof schema>();
  const comp = (await db2.select({ email: schema.companies.email }).from(schema.companies)
    .where(eq(schema.companies.id, companyId)).limit(1))[0];
  try {
    const res = await fetch("https://api.hubapi.com/crm/v3/objects/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(emailEngagementInput(hsId, subject, body, comp?.email ?? "", sentAtMs)),
    });
    if (!res.ok) {
      console.error(`[dialer] HubSpot email engagement push failed: ${res.status} ${await res.text()}`);
    }
  } catch (err) {
    console.error("[dialer] HubSpot email engagement push error:", err);
  }
  try {
    const noteRes = await fetch("https://api.hubapi.com/crm/v3/objects/notes", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        properties: { hs_note_body: emailCopyText(subject, body, comp?.email ?? "", sentAtMs), hs_timestamp: sentAtMs },
        associations: [{ to: { id: hsId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 190 }] }],
      }),
    });
    if (!noteRes.ok) {
      console.error(`[dialer] HubSpot email tag note failed: ${noteRes.status} ${await noteRes.text()}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("[dialer] HubSpot email tag note error:", err);
    return false;
  }
}

// Bulk path: one structured note per recipient company, batch-created
// (100 per request) so a 50-practice BCC batch is one HubSpot call.
async function hubspotPushBulkEmailNotes(
  ctx: Ctx, token: string, companyIds: number[], subject: string, sentAtMs: number, body = "",
): Promise<number> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.companies);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const inputs: unknown[] = [];
  const noteInputs: unknown[] = [];
  for (const companyId of companyIds) {
    let hsId = byId.get(companyId)?.hubspotId ?? null;
    if (!hsId) hsId = await hubspotResolveCompanyId(ctx, token, companyId);
    if (!hsId) {
      console.error(`[dialer] HubSpot bulk email note skipped: no HubSpot match for company ${companyId}`);
      continue;
    }
    inputs.push(emailEngagementInput(hsId, subject, body, byId.get(companyId)?.email ?? "", sentAtMs));
    noteInputs.push({
      properties: { hs_note_body: emailCopyText(subject, body, byId.get(companyId)?.email ?? "", sentAtMs), hs_timestamp: sentAtMs },
      associations: [{ to: { id: hsId }, types: [{ associationCategory: "HUBSPOT_DEFINED", associationTypeId: 190 }] }],
    });
  }
  let noted = 0;
  for (let i = 0; i < inputs.length; i += 100) {
    const chunk = inputs.slice(i, i + 100);
    try {
      const res = await fetch("https://api.hubapi.com/crm/v3/objects/emails/batch/create", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ inputs: chunk }),
      });
      if (!res.ok) {
        console.error(`[dialer] HubSpot bulk email notes failed: ${res.status} ${await res.text()}`);
        continue;
      }
      const body = (await res.json()) as { results?: unknown[] };
      noted += body.results?.length ?? chunk.length;
      const noteRes = await fetch("https://api.hubapi.com/crm/v3/objects/notes/batch/create", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ inputs: noteInputs.slice(i, i + 100) }),
      });
      if (!noteRes.ok) {
        console.error(`[dialer] HubSpot bulk email tag notes failed: ${noteRes.status} ${await noteRes.text()}`);
      }
    } catch (err) {
      console.error("[dialer] HubSpot bulk email notes error:", err);
    }
  }
  return noted;
}

// Push a reminder state change to HubSpot as a structured note so it
// survives a dialer redeploy. Best-effort.
async function hubspotPushReminderState(
  ctx: Ctx, companyId: number, tag: string, human: string,
): Promise<void> {
  const token = await getSetting(ctx, "hubspot_token");
  if (!token) return;
  await hubspotPushOutcome(ctx, token, companyId, "callback reminder", `${human} ${tag}`);
}

// On sync, rebuild dialer state from HubSpot notes: latest dialer outcome
// per company sets status + restores a call log; latest callback tag
// (unless a later done tag) recreates the reminder. This is what stops
// already-called prospects returning to the to-call queue after an update.
async function hubspotRestoreFromNotes(
  ctx: Ctx, token: string,
): Promise<{ statuses: number; reminders: number; emails: number }> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.companies);
  const withHs = rows.filter((r) => r.hubspotId);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  let statuses = 0, remindersMade = 0, emailsMade = 0;
  // Batch associations companies -> notes, 100 at a time.
  const noteIdsByCompany = new Map<string, string[]>();
  for (let i = 0; i < withHs.length; i += 100) {
    const chunk = withHs.slice(i, i + 100);
    try {
      const res = await fetch("https://api.hubapi.com/crm/v4/associations/companies/notes/batch/read", {
        method: "POST", headers,
        body: JSON.stringify({ inputs: chunk.map((c) => ({ id: c.hubspotId })) }),
      });
      if (!res.ok) { console.error(`[dialer] notes assoc batch failed ${res.status}`); continue; }
      const body = (await res.json()) as { results?: Array<{ from?: { id: string }; to?: Array<{ toObjectId: number | string }> }> };
      for (const r of body.results ?? []) {
        if (r.from?.id && r.to?.length) noteIdsByCompany.set(String(r.from.id), r.to.map((t) => String(t.toObjectId)));
      }
    } catch (err) { console.error("[dialer] notes assoc error", err); }
  }
  const allNoteIds = [...new Set([...noteIdsByCompany.values()].flat())];
  
  const notesById = new Map<string, { body: string; ts: number }>();
  for (let i = 0; i < allNoteIds.length; i += 100) {
    const chunk = allNoteIds.slice(i, i + 100);
    try {
      const res = await fetch("https://api.hubapi.com/crm/v3/objects/notes/batch/read", {
        method: "POST", headers,
        body: JSON.stringify({ properties: ["hs_note_body", "hs_timestamp"], inputs: chunk.map((id) => ({ id })) }),
      });
      if (!res.ok) { console.error(`[dialer] notes batch read failed ${res.status}`); continue; }
      const body = (await res.json()) as { results?: Array<{ id: string; properties?: Record<string, string | null> }> };
      for (const n of body.results ?? []) {
        notesById.set(String(n.id), {
          body: n.properties?.hs_note_body ?? "",
          ts: n.properties?.hs_timestamp ? new Date(n.properties.hs_timestamp).getTime() : 0,
        });
      }
    } catch (err) { console.error("[dialer] notes read error", err); }
  }
  // Email engagements (full copies) are the other restore source.
  const emailIdsByCompany = new Map<string, string[]>();
  for (let i = 0; i < withHs.length; i += 100) {
    const chunk = withHs.slice(i, i + 100);
    try {
      const res = await fetch("https://api.hubapi.com/crm/v4/associations/companies/emails/batch/read", {
        method: "POST", headers,
        body: JSON.stringify({ inputs: chunk.map((c) => ({ id: c.hubspotId })) }),
      });
      if (!res.ok) { console.error(`[dialer] emails assoc batch failed ${res.status}`); continue; }
      const body = (await res.json()) as { results?: Array<{ from?: { id: string }; to?: Array<{ toObjectId: number | string }> }> };
      for (const r of body.results ?? []) {
        if (r.from?.id && r.to?.length) emailIdsByCompany.set(String(r.from.id), r.to.map((t) => String(t.toObjectId)));
      }
    } catch (err) { console.error("[dialer] emails assoc error", err); }
  }
  const allEmailIds = [...new Set([...emailIdsByCompany.values()].flat())];
  const emailsById = new Map<string, { subject: string; text: string; ts: number }>();
  for (let i = 0; i < allEmailIds.length; i += 100) {
    const chunk = allEmailIds.slice(i, i + 100);
    try {
      const res = await fetch("https://api.hubapi.com/crm/v3/objects/emails/batch/read", {
        method: "POST", headers,
        body: JSON.stringify({ properties: ["hs_email_subject", "hs_email_text", "hs_timestamp"], inputs: chunk.map((id) => ({ id })) }),
      });
      if (!res.ok) { console.error(`[dialer] emails batch read failed ${res.status}`); continue; }
      const body = (await res.json()) as { results?: Array<{ id: string; properties?: Record<string, string | null> }> };
      for (const n of body.results ?? []) {
        emailsById.set(String(n.id), {
          subject: n.properties?.hs_email_subject ?? "",
          text: n.properties?.hs_email_text ?? "",
          ts: n.properties?.hs_timestamp ? new Date(n.properties.hs_timestamp).getTime() : 0,
        });
      }
    } catch (err) { console.error("[dialer] emails read error", err); }
  }
  const existingLogs = await db.select().from(schema.callLogs);
  const existingReminders = await db.select().from(schema.reminders).where(isNull(schema.reminders.doneAt));
  const existingEmailLogs = await db.select().from(schema.emailLogs);
  for (const company of withHs) {
    const ids = noteIdsByCompany.get(company.hubspotId as string) ?? [];
    const notes = ids.map((id) => notesById.get(id)).filter(Boolean)
      .sort((a, b) => (a!.ts - b!.ts)) as { body: string; ts: number }[];
    const dialerNotes = notes.filter((n) => /Cold call logged from the dialer|Email logged from the dialer|dialer-status:|dialer-callback:|dialer-reminder-done|dialer-emailed:|outcome:\s*emailed/.test(n.body));
    const engagementIds = emailIdsByCompany.get(company.hubspotId as string) ?? [];
    if (dialerNotes.length === 0 && engagementIds.length === 0) continue;
    // Latest outcome/status
    let latestStatus: string | null = null, latestOutcome: string | null = null, latestTs = 0, latestNote = "";
    let callbackAt: string | null = null, callbackContact = "", callbackNote = "", callbackTs = 0, doneTs = 0;
    for (const n of dialerNotes) {
      const outcomeMatch = n.body.match(/outcome:\s*([a-z_]+)/);
      const statusMatch = n.body.match(/\[dialer-status:([a-z_]+)\]/);
      if (outcomeMatch && OUTCOME_TO_STATUS[outcomeMatch[1] as keyof typeof OUTCOME_TO_STATUS]) {
        latestOutcome = outcomeMatch[1] ?? null; latestStatus = statusMatch?.[1] ?? OUTCOME_TO_STATUS[latestOutcome as keyof typeof OUTCOME_TO_STATUS];
        latestTs = n.ts; latestNote = n.body;
      }
      const cb = n.body.match(/\[dialer-callback:([^\]]+)\]/);
      if (cb) {
        callbackAt = cb[1] ?? null; callbackTs = n.ts;
        callbackContact = n.body.match(/\[dialer-contact:([^\]]+)\]/)?.[1] ?? "";
        callbackNote = n.body.replace(/\[dialer-[^\]]+\]/g, "").trim();
      }
      if (/dialer-reminder-done/.test(n.body)) doneTs = Math.max(doneTs, n.ts);
    }
    if (latestStatus && latestOutcome) {
      const isNewer = !company.lastCalledAt || latestTs >= company.lastCalledAt;
      if (company.status === "new" || isNewer) {
        await db.update(schema.companies).set({
          status: latestStatus as typeof company.status,
          lastCalledAt: Math.max(company.lastCalledAt ?? 0, latestTs) || null,
        }).where(eq(schema.companies.id, company.id));
        statuses++;
      }
      const hasLog = existingLogs.some((l) => l.companyId === company.id && Math.abs(l.createdAt - latestTs) < 5 * 60000);
      if (!hasLog && latestTs > 0) {
        const cleanNote = latestNote
          .replace(/^Cold call logged from the dialer — outcome: [a-z_]+ —?\s*/, "")
          .replace(/\[dialer-[^\]]+\]/g, "").trim();
        await db.insert(schema.callLogs).values({
          companyId: company.id,
          outcome: latestOutcome as (typeof schema.callLogs.$inferInsert)["outcome"],
          note: cleanNote.slice(0, 500), createdAt: latestTs,
        });
      }
    }
    // Restore every emailed tag (and legacy untagged single-email
    // notes) as an email log. Tagged notes carry the exact log time,
    // so re-sync dedupes on company + timestamp and stays idempotent;
    // emailed counts, last-emailed, emailedToday and Recent emails all
    // derive from these logs. Email notes never touch call status.
    for (const n of dialerNotes) {
      const tag = n.body.match(/\[dialer-emailed:([^\]]+)\]/);
      const isLegacyEmail = !tag && /outcome:\s*emailed via Gmail/.test(n.body);
      if (!tag && !isLegacyEmail) continue;
      const emailTs = tag ? new Date(tag[1] as string).getTime() : n.ts;
      if (!emailTs || isNaN(emailTs)) continue;
      const subjectMatch = n.body.match(/^Subject:\s*(.+)$/m) ?? n.body.match(/subject:\s*(.+?)\s*\[dialer-emailed:/);
      const legacySubject = n.body.match(/outcome:\s*emailed via Gmail\s*—\s*(.+)$/);
      const subject = (subjectMatch?.[1] ?? legacySubject?.[1] ?? "")
        .replace(/\[dialer-[^\]]+\]/g, "").trim().slice(0, 300);
      const dupe = existingEmailLogs.some((l) =>
        l.companyId === company.id &&
        (tag
          ? Math.abs(l.createdAt - emailTs) < 2000
          : Math.abs(l.createdAt - emailTs) < 5 * 60000 && l.subject === subject));
      if (dupe) continue;
      const inserted = await db.insert(schema.emailLogs).values({
        companyId: company.id, subject, createdAt: emailTs,
      }).returning({ id: schema.emailLogs.id });
      existingEmailLogs.push({ id: inserted[0]!.id, companyId: company.id, subject, createdAt: emailTs });
      emailsMade++;
    }
    for (const eid of engagementIds) {
      const eng = emailsById.get(eid);
      if (!eng) continue;
      const tag = eng.text.match(/\[dialer-emailed:([^\]]+)\]/);
      if (!tag && !/Dental Supply USA/.test(eng.subject)) continue;
      const emailTs = tag ? new Date(tag[1] as string).getTime() : eng.ts;
      if (!emailTs || isNaN(emailTs)) continue;
      const subject = eng.subject.slice(0, 300);
      const dupe = existingEmailLogs.some((l) =>
        l.companyId === company.id && l.subject === subject &&
        Math.abs(l.createdAt - emailTs) < 5 * 60000);
      if (dupe) continue;
      const inserted = await db.insert(schema.emailLogs).values({
        companyId: company.id, subject, createdAt: emailTs,
      }).returning({ id: schema.emailLogs.id });
      existingEmailLogs.push({ id: inserted[0]!.id, companyId: company.id, subject, createdAt: emailTs });
      emailsMade++;
    }
    if (callbackAt && callbackTs > doneTs) {
      const dueMs = new Date(callbackAt).getTime();
      const exists = existingReminders.some((r) => r.companyId === company.id && Math.abs(r.dueAt - dueMs) < 60000);
      if (!exists && !isNaN(dueMs)) {
        await db.insert(schema.reminders).values({
          companyId: company.id, dueAt: dueMs, contact: callbackContact,
          note: callbackNote.slice(0, 500), createdAt: Date.now(),
        });
        remindersMade++;
      }
    }
  }
  return { statuses, reminders: remindersMade, emails: emailsMade };
}

async function getSetting(ctx: Ctx, key: string): Promise<string | null> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

export const Actions = {
  importCompanies: defineAction({
    description:
      "Seeds the dialer with Brian's 575 Dental Supply USA companies (the list already in his HubSpot) the first time it runs; a no-op after that.",
    request: z.object({}),
    response: z.object({ inserted: z.number(), total: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ id: schema.companies.id })
        .from(schema.companies)
        .limit(1);
      if (existing.length > 0) {
        const all = await db
          .select({ id: schema.companies.id })
          .from(schema.companies);
        return { inserted: 0, total: all.length };
      }
      const now = Date.now();
      const CHUNK = 50;
      for (let i = 0; i < SEED_COMPANIES.length; i += CHUNK) {
        const chunk = SEED_COMPANIES.slice(i, i + CHUNK);
        await db.insert(schema.companies).values(
          chunk.map((c) => ({
            name: c.name,
            address: c.address,
            city: c.city,
            state: c.state,
            zip: c.zip,
            phone: c.phone,
            dentist: c.dentist,
            specialty: c.specialty,
            email: c.email,
            status: "new" as const,
            createdAt: now,
          })),
        );
      }
      ctx.invalidateQueries();
      return { inserted: SEED_COMPANIES.length, total: SEED_COMPANIES.length };
    },
  }),

  getDialer: defineAction({
    description:
      "Returns the full call queue (companies with status and call counts), today's stats, and HubSpot connection state.",
    request: z.object({}),
    response: dialerResponse,
    async handler(ctx): Promise<z.infer<typeof dialerResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.companies)
        .orderBy(asc(schema.companies.name));
      const logs = await db
        .select()
        .from(schema.callLogs)
        .orderBy(desc(schema.callLogs.createdAt));

      const counts = new Map<number, number>();
      const lastOutcome = new Map<number, z.infer<typeof outcomeEnum>>();
      for (const log of logs) {
        counts.set(log.companyId, (counts.get(log.companyId) ?? 0) + 1);
        if (!lastOutcome.has(log.companyId)) {
          lastOutcome.set(log.companyId, log.outcome);
        }
      }
      const emailLogsRows = await db
        .select()
        .from(schema.emailLogs)
        .orderBy(desc(schema.emailLogs.createdAt));
      const emailCounts = new Map<number, number>();
      const lastEmailed = new Map<number, number>();
      for (const elog of emailLogsRows) {
        emailCounts.set(elog.companyId, (emailCounts.get(elog.companyId) ?? 0) + 1);
        if (!lastEmailed.has(elog.companyId)) lastEmailed.set(elog.companyId, elog.createdAt);
      }

      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      const calledToday = logs.filter(
        (l) => l.createdAt >= startOfToday.getTime(),
      ).length;
      const emailedToday = emailLogsRows.filter(
        (l) => l.createdAt >= startOfToday.getTime(),
      ).length;

      const token = await getSetting(ctx, "hubspot_token");
      const lastSynced = await getSetting(ctx, "hubspot_last_synced_at");
      const reminderRows = await db.select().from(schema.reminders)
        .where(isNull(schema.reminders.doneAt))
        .orderBy(asc(schema.reminders.dueAt));
      const companyById = new Map(rows.map((r) => [r.id, r]));
      // Duplicate-proof queue: group practice variants; contacted
      // groups (any status/call/email/reminder) are all ineligible,
      // untouched groups queue exactly one representative.
      const reminderCompanyIds = new Set(reminderRows.map((r) => r.companyId));
      const queueEligible = new Set<number>();
      const alreadyContacted = new Set<number>();
      for (const group of groupPractices(rows).values()) {
        const contacted = group.some((r) =>
          r.status !== "new" || (counts.get(r.id) ?? 0) > 0 ||
          (emailCounts.get(r.id) ?? 0) > 0 || reminderCompanyIds.has(r.id));
        if (contacted) { for (const r of group) alreadyContacted.add(r.id); continue; }
        const rep = [...group].sort((a, b) =>
          Number(Boolean(b.email)) - Number(Boolean(a.email)) ||
          Number(Boolean(b.hubspotId)) - Number(Boolean(a.hubspotId)) ||
          a.id - b.id)[0];
        if (rep) queueEligible.add(rep.id);
      }

      return {
        reminders: reminderRows.flatMap((r) => {
          const c = companyById.get(r.companyId);
          return c ? [{
            id: r.id, companyId: r.companyId, companyName: c.name,
            phone: c.phone, city: c.city,
            dueAt: new Date(r.dueAt).toISOString(),
            contact: r.contact, note: r.note,
            createdAt: new Date(r.createdAt).toISOString(),
          }] : [];
        }),
        companies: rows.map((r) => ({
          id: r.id,
          name: r.name,
          address: r.address,
          city: r.city,
          state: r.state,
          zip: r.zip,
          phone: r.phone,
          dentist: r.dentist,
          specialty: r.specialty,
          email: r.email,
          status: r.status,
          lastCalledAt: r.lastCalledAt
            ? new Date(r.lastCalledAt).toISOString()
            : null,
          callCount: counts.get(r.id) ?? 0,
          lastOutcome: lastOutcome.get(r.id) ?? null,
          emailCount: emailCounts.get(r.id) ?? 0,
          lastEmailedAt: lastEmailed.has(r.id)
            ? new Date(lastEmailed.get(r.id) as number).toISOString()
            : null,
          queueEligible: queueEligible.has(r.id),
          alreadyContacted: alreadyContacted.has(r.id),
        })),
        stats: {
          total: rows.length,
          remaining: queueEligible.size,
          calledToday,
          callbacks: reminderRows.length,
          interested: rows.filter((r) => r.status === "interested").length,
          emailedToday,
          withEmail: rows.filter((r) => r.email.trim().length > 3).length,
          dueReminders: reminderRows.filter((r) => r.dueAt <= Date.now()).length,
          upcomingReminders: reminderRows.length,
        },
        hubspot: {
          connected: token != null && token.length > 0,
          lastSyncedAt: lastSynced,
        },
      };
    },
  }),

  logCall: defineAction({
    description:
      "Logs the outcome of a call to a company, updates the company's status, and stamps its last-called time.",
    request: z.object({
      companyId: z.number().int().positive(),
      outcome: outcomeEnum,
      note: z.string().trim().max(500).default(""),
      reminderDueAt: z.string().datetime().nullable().default(null),
      reminderContact: z.string().trim().max(200).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      await db.insert(schema.callLogs).values({
        companyId: args.companyId,
        outcome: args.outcome,
        note: args.note,
        createdAt: now,
      });
      await db
        .update(schema.companies)
        .set({ status: OUTCOME_TO_STATUS[args.outcome], lastCalledAt: now })
        .where(eq(schema.companies.id, args.companyId));
      if (args.reminderDueAt) {
        await db.insert(schema.reminders).values({
          companyId: args.companyId,
          dueAt: new Date(args.reminderDueAt).getTime(),
          contact: args.reminderContact,
          note: args.note,
          createdAt: now,
        });
      }
      // Live push: if HubSpot is connected in-app, drop a note with the
      // outcome on the company in HubSpot right away.
      const token = await getSetting(ctx, "hubspot_token");
      if (token) {
        await hubspotPushOutcome(
          ctx,
          token,
          args.companyId,
          args.outcome,
          args.note + (args.reminderDueAt ? ` Callback reminder set for ${new Date(args.reminderDueAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles" })} PT${args.reminderContact ? ` — ask for ${args.reminderContact}` : ""}. [dialer-callback:${args.reminderDueAt}]${args.reminderContact ? ` [dialer-contact:${args.reminderContact}]` : ""}` : ""),
        );
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  createReminder: defineAction({
    description: "Creates a callback reminder for a company at a due date/time, with who to ask for and why.",
    request: z.object({
      companyId: z.number().int().positive(),
      dueAt: z.string().datetime(),
      contact: z.string().trim().max(200).default(""),
      note: z.string().trim().max(500).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const r = await db.insert(schema.reminders).values({
        companyId: args.companyId, dueAt: new Date(args.dueAt).getTime(),
        contact: args.contact, note: args.note, createdAt: Date.now(),
      }).returning({ id: schema.reminders.id });
      await hubspotPushReminderState(ctx, args.companyId,
        `[dialer-callback:${args.dueAt}]${args.contact ? ` [dialer-contact:${args.contact}]` : ""}`,
        `Callback reminder set${args.note ? ` — ${args.note}` : ""}.`);
      ctx.invalidateQueries();
      return { id: r[0]!.id };
    },
  }),

  updateReminder: defineAction({
    description: "Snoozes or edits a callback reminder (new due time, contact, or note).",
    request: z.object({
      id: z.number().int().positive(),
      dueAt: z.string().datetime().optional(),
      contact: z.string().trim().max(200).optional(),
      note: z.string().trim().max(500).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const before = (await db.select().from(schema.reminders).where(eq(schema.reminders.id, args.id)).limit(1))[0];
      await db.update(schema.reminders).set({
        ...(args.dueAt ? { dueAt: new Date(args.dueAt).getTime() } : {}),
        ...(args.contact !== undefined ? { contact: args.contact } : {}),
        ...(args.note !== undefined ? { note: args.note } : {}),
      }).where(eq(schema.reminders.id, args.id));
      if (before && args.dueAt) {
        await hubspotPushReminderState(ctx, before.companyId,
          `[dialer-callback:${args.dueAt}]${(args.contact ?? before.contact) ? ` [dialer-contact:${args.contact ?? before.contact}]` : ""}`,
          `Callback reminder moved${(args.note ?? before.note) ? ` — ${args.note ?? before.note}` : ""}.`);
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  completeReminder: defineAction({
    description: "Marks a callback reminder done; the call log stays.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const before = (await db.select().from(schema.reminders).where(eq(schema.reminders.id, args.id)).limit(1))[0];
      await db.update(schema.reminders).set({ doneAt: Date.now() })
        .where(eq(schema.reminders.id, args.id));
      if (before) await hubspotPushReminderState(ctx, before.companyId, "[dialer-reminder-done]", "Callback reminder done.");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  deleteReminder: defineAction({
    description: "Deletes a callback reminder entirely (e.g. set by mistake).",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const before = (await db.select().from(schema.reminders).where(eq(schema.reminders.id, args.id)).limit(1))[0];
      await db.delete(schema.reminders).where(eq(schema.reminders.id, args.id));
      if (before) await hubspotPushReminderState(ctx, before.companyId, "[dialer-reminder-done]", "Callback reminder deleted.");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  restoreState: defineAction({
    description: "One-time restore of statuses/call+email logs/reminders from a Muse backup after a no-volume redeploy wiped the DB. Only runs when there are no call logs yet, requires the restore code (hash checked), and never pushes anything to HubSpot.",
    request: z.object({
      code: z.string().min(10).max(200),
      companies: z.array(z.object({
        name: z.string(), phone: z.string(), status: statusEnum,
        lastCalledAt: z.string().datetime().nullable(),
      })).max(1000),
      calls: z.array(z.object({
        companyName: z.string(), phone: z.string(), outcome: outcomeEnum,
        note: z.string().max(500), createdAt: z.string().datetime(),
      })).max(1000),
      emails: z.array(z.object({
        companyName: z.string(), phone: z.string(),
        subject: z.string().max(300), createdAt: z.string().datetime(),
      })).max(2000),
      reminders: z.array(z.object({
        companyName: z.string(), phone: z.string(), dueAt: z.string().datetime(),
        contact: z.string().max(200).default(""), note: z.string().max(500).default(""),
      })).max(500).default([]),
    }),
    response: z.object({ status: z.enum(["restored","refused"]), message: z.string(), calls: z.number(), emails: z.number(), reminders: z.number() }),
    async handler(ctx, args) {
      const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(args.code)))]
        .map((b) => b.toString(16).padStart(2, "0")).join("");
      if (digest !== "713b912b807947d4cd5e6b18704680d7afaa52e13e4b4306016c38c11137f7af") {
        return { status: "refused" as const, message: "Wrong restore code.", calls: 0, emails: 0, reminders: 0 };
      }
      const db = ctx.db<typeof schema>();
      const existingLogs = await db.select({ id: schema.callLogs.id }).from(schema.callLogs).limit(1);
      if (existingLogs.length > 0) {
        return { status: "refused" as const, message: "Call logs already exist — restore only runs on a wiped database.", calls: 0, emails: 0, reminders: 0 };
      }
      let rows = await db.select().from(schema.companies);
      if (rows.length === 0) {
        const now = Date.now();
        for (let i = 0; i < SEED_COMPANIES.length; i += 50) {
          await db.insert(schema.companies).values(SEED_COMPANIES.slice(i, i + 50).map((c) => ({
            name: c.name, address: c.address, city: c.city, state: c.state, zip: c.zip,
            phone: c.phone, dentist: c.dentist, specialty: c.specialty, email: c.email,
            status: "new" as const, createdAt: now,
          })));
        }
        rows = await db.select().from(schema.companies);
      }
      const byKey = new Map(rows.map((r) => [`${r.name.trim().toLowerCase()}|${digits(r.phone)}`, r]));
      const byPhone = new Map(rows.map((r) => [digits(r.phone), r]));
      const find = (name: string, phone: string) =>
        byKey.get(`${name.trim().toLowerCase()}|${digits(phone)}`) ?? byPhone.get(digits(phone));
      for (const c of args.companies) {
        const row = find(c.name, c.phone);
        if (row) await db.update(schema.companies).set({
          status: c.status,
          lastCalledAt: c.lastCalledAt ? new Date(c.lastCalledAt).getTime() : row.lastCalledAt,
        }).where(eq(schema.companies.id, row.id));
      }
      let calls = 0, emails = 0, reminders = 0;
      for (const call of args.calls) {
        const row = find(call.companyName, call.phone);
        if (!row) continue;
        await db.insert(schema.callLogs).values({ companyId: row.id, outcome: call.outcome, note: call.note, createdAt: new Date(call.createdAt).getTime() });
        calls++;
      }
      for (const em of args.emails) {
        const row = find(em.companyName, em.phone);
        if (!row) continue;
        await db.insert(schema.emailLogs).values({ companyId: row.id, subject: em.subject, createdAt: new Date(em.createdAt).getTime() });
        emails++;
      }
      for (const rem of args.reminders) {
        const row = find(rem.companyName, rem.phone);
        if (!row) continue;
        await db.insert(schema.reminders).values({ companyId: row.id, dueAt: new Date(rem.dueAt).getTime(), contact: rem.contact, note: rem.note, createdAt: Date.now() });
        reminders++;
      }
      ctx.invalidateQueries();
      return { status: "restored" as const, message: `Restored ${calls} call logs, ${emails} email logs, ${reminders} reminders.`, calls, emails, reminders };
    },
  }),

  logEmail: defineAction({
    description:
      "Logs that Brian opened a Gmail compose to email a company from the dialer, so the practice shows an emailed count and last-emailed time.",
    request: z.object({
      companyId: z.number().int().positive(),
      subject: z.string().trim().max(300).default(""),
      body: z.string().max(20000).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      await db.insert(schema.emailLogs).values({
        companyId: args.companyId,
        subject: args.subject,
        createdAt: now,
      });
      // Best-effort structured HubSpot note so this email survives a
      // redeploy and restores on the next sync, same as calls.
      const token = await getSetting(ctx, "hubspot_token");
      if (token) {
        await hubspotPushEmailNote(ctx, token, args.companyId, args.subject, now, args.body);
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  logBulkEmail: defineAction({
    description:
      "Logs a bulk Gmail open (one BCC batch or a send-all run) for many companies at once, so each practice shows an emailed count and last-emailed time.",
    request: z.object({
      companyIds: z.array(z.number().int().positive()).min(1).max(400),
      subject: z.string().trim().max(300).default(""),
      body: z.string().max(20000).default(""),
    }),
    response: z.object({ logged: z.number(), hubspotNoted: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      let logged = 0;
      // Insert in small chunks to keep each statement light.
      for (const companyId of args.companyIds) {
        await db.insert(schema.emailLogs).values({
          companyId,
          subject: args.subject,
          createdAt: now,
        });
        logged++;
      }
      // One structured HubSpot note per recipient company so the whole
      // batch restores after a redeploy instead of vanishing.
      let hubspotNoted = 0;
      const token = await getSetting(ctx, "hubspot_token");
      if (token) {
        hubspotNoted = await hubspotPushBulkEmailNotes(ctx, token, args.companyIds, args.subject, now, args.body);
      }
      ctx.invalidateQueries();
      return { logged, hubspotNoted };
    },
  }),

  listRecentEmails: defineAction({
    description: "Lists the most recent emails opened from the dialer, newest first.",
    request: z.object({ limit: z.number().int().positive().max(100).default(30) }),
    response: z.object({
      emails: z.array(
        z.object({
          id: z.number(),
          companyName: z.string(),
          companyEmail: z.string(),
          subject: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const logs = await db
        .select()
        .from(schema.emailLogs)
        .orderBy(desc(schema.emailLogs.createdAt))
        .limit(args.limit);
      const companyRows = await db
        .select({ id: schema.companies.id, name: schema.companies.name, email: schema.companies.email })
        .from(schema.companies);
      const byId = new Map(companyRows.map((c) => [c.id, c]));
      return {
        emails: logs.map((l) => ({
          id: l.id,
          companyName: byId.get(l.companyId)?.name ?? "Unknown company",
          companyEmail: byId.get(l.companyId)?.email ?? "",
          subject: l.subject,
          createdAt: new Date(l.createdAt).toISOString(),
        })),
      };
    },
  }),

  setCompanyStatus: defineAction({
    description:
      "Manually sets a company's status (e.g. back to New, or Do not call) without logging a call.",
    request: z.object({
      companyId: z.number().int().positive(),
      status: statusEnum,
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.companies)
        .set({ status: args.status })
        .where(eq(schema.companies.id, args.companyId));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addCompany: defineAction({
    description:
      "Adds one new prospect (dental practice) to the call list, skipping it as a duplicate when a company with the same name, phone, and street address already exists.",
    request: prospectInput,
    response: addCompanyResponse,
    async handler(ctx, args): Promise<z.infer<typeof addCompanyResponse>> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({
          id: schema.companies.id,
          name: schema.companies.name,
          phone: schema.companies.phone,
          address: schema.companies.address,
        })
        .from(schema.companies);
      const key = dupeKey(args.name, args.phone, args.address);
      const dupe = existing.find(
        (c) => dupeKey(c.name, c.phone, c.address) === key,
      );
      if (dupe) {
        return {
          status: "duplicate" as const,
          id: dupe.id,
          message: `"${dupe.name}" with that phone and address is already on the list — skipped so it isn't added twice.`,
        };
      }
      const result = await db
        .insert(schema.companies)
        .values({
          name: args.name,
          phone: args.phone,
          address: args.address,
          city: args.city,
          state: args.state,
          zip: args.zip,
          dentist: args.dentist,
          specialty: args.specialty,
          email: args.email,
          status: "new",
          createdAt: Date.now(),
        })
        .returning({ id: schema.companies.id });
      const inserted = result[0];
      if (!inserted) throw new Error("addCompany: insert returned no rows");
      // Live push: if HubSpot is connected in-app, create the company
      // there too and remember its HubSpot id for later call notes.
      const token = await getSetting(ctx, "hubspot_token");
      if (token) {
        const hsId = await hubspotPushCompany(token, {
          name: args.name,
          phone: args.phone,
          address: args.address,
          city: args.city,
          state: args.state,
          zip: args.zip,
        });
        if (hsId) {
          await db
            .update(schema.companies)
            .set({ hubspotId: hsId })
            .where(eq(schema.companies.id, inserted.id));
        }
      }
      ctx.invalidateQueries();
      return {
        status: "added" as const,
        id: inserted.id,
        message: `${args.name} added to the call list.`,
      };
    },
  }),

  importProspects: defineAction({
    description:
      "Imports a batch of new prospects at once (from a CSV the user picks in the app), skipping any whose name + phone + street address matches a company already on the list or another row in the same batch.",
    request: z.object({
      rows: z.array(prospectInput).min(1).max(1000),
    }),
    response: z.object({
      inserted: z.number(),
      duplicates: z.number(),
      duplicateNames: z.array(z.string()),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({
          name: schema.companies.name,
          phone: schema.companies.phone,
          address: schema.companies.address,
        })
        .from(schema.companies);
      const seen = new Set(
        existing.map((c) => dupeKey(c.name, c.phone, c.address)),
      );
      let inserted = 0;
      let duplicates = 0;
      const duplicateNames: string[] = [];
      const now = Date.now();
      for (const row of args.rows) {
        const key = dupeKey(row.name, row.phone, row.address);
        if (seen.has(key)) {
          duplicates++;
          if (duplicateNames.length < 20) duplicateNames.push(row.name);
          continue;
        }
        seen.add(key);
        await db.insert(schema.companies).values({
          name: row.name,
          phone: row.phone,
          address: row.address,
          city: row.city,
          state: row.state,
          zip: row.zip,
          dentist: row.dentist,
          specialty: row.specialty,
          email: row.email,
          status: "new",
          createdAt: now,
        });
        inserted++;
      }
      if (inserted > 0) ctx.invalidateQueries();
      return { inserted, duplicates, duplicateNames, total: args.rows.length };
    },
  }),

  exportProspects: defineAction({
    description:
      "Returns every prospect on the list as a HubSpot-import-ready CSV with the same columns used for Brian's earlier HubSpot imports (Company name, Street Address, City, State/Region, Postal Code, Phone Number, Dentist(s), Specialty / Type, Email).",
    request: z.object({}),
    response: z.object({ csv: z.string(), count: z.number() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.companies)
        .orderBy(asc(schema.companies.name));
      const esc = (v: string) =>
        /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
      const header =
        "Company name,Street Address,City,State/Region,Postal Code,Phone Number,Dentist(s),Specialty / Type,Email";
      const lines = rows.map((r) =>
        [
          r.name,
          r.address,
          r.city,
          r.state,
          r.zip,
          r.phone,
          r.dentist,
          r.specialty,
          r.email,
        ]
          .map(esc)
          .join(","),
      );
      return { csv: [header, ...lines].join("\n") + "\n", count: rows.length };
    },
  }),

  listRecentCalls: defineAction({
    description:
      "Lists the most recent logged calls across all companies, newest first.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(30),
    }),
    response: z.object({
      calls: z.array(
        z.object({
          id: z.number(),
          companyName: z.string(),
          outcome: outcomeEnum,
          note: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const logs = await db
        .select()
        .from(schema.callLogs)
        .orderBy(desc(schema.callLogs.createdAt))
        .limit(args.limit);
      const companyRows = await db
        .select({ id: schema.companies.id, name: schema.companies.name })
        .from(schema.companies);
      const names = new Map(companyRows.map((c) => [c.id, c.name]));
      return {
        calls: logs.map((l) => ({
          id: l.id,
          companyName: names.get(l.companyId) ?? "Unknown company",
          outcome: l.outcome,
          note: l.note,
          createdAt: new Date(l.createdAt).toISOString(),
        })),
      };
    },
  }),

  saveHubSpotToken: defineAction({
    description:
      "Saves Brian's HubSpot private-app token server-side so the dialer can sync with his HubSpot companies. The token is never sent back to the client.",
    request: z.object({ token: z.string().trim().min(10).max(300) }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .insert(schema.settings)
        .values({ key: "hubspot_token", value: args.token })
        .onConflictDoUpdate({
          target: schema.settings.key,
          set: { value: args.token },
        });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  disconnectHubSpot: defineAction({
    description: "Removes the saved HubSpot token from the dialer.",
    request: z.object({}),
    response: okResponse,
    async handler(ctx): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.settings)
        .where(eq(schema.settings.key, "hubspot_token"));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  syncHubSpot: defineAction({
    description:
      "Pulls companies from Brian's HubSpot via the CRM API using his saved private-app token and upserts them into the call list. Reports not_connected when no token is saved.",
    request: z.object({}),
    response: syncResponse,
    async handler(ctx): Promise<z.infer<typeof syncResponse>> {
      const token = await getSetting(ctx, "hubspot_token");
      if (!token) {
        return {
          status: "not_connected" as const,
          message:
            "No HubSpot token saved yet. Paste a private-app token above to turn on live sync.",
          upserted: 0,
        };
      }
      const db = ctx.db<typeof schema>();
      try {
        // Mutable local list: maps/scores update as rows merge/insert
        // during this sync, so duplicate seed/HubSpot variants never
        // stale-match or rename the wrong row (Moran/Wright bug: a
        // by-phone map overwrote Moran with Wright, HubSpot Moran
        // renamed the Wright row, seed Moran stayed "new" in queue).
        const existing = await db.select().from(schema.companies);

        let after: string | undefined;
        let upserted = 0;
        for (let page = 0; page < 25; page++) {
          const url = new URL(
            "https://api.hubapi.com/crm/v3/objects/companies",
          );
          url.searchParams.set(
            "properties",
            "name,phone,city,state,zip,address,domain,email",
          );
          url.searchParams.set("limit", "100");
          if (after) url.searchParams.set("after", after);
          const res = await fetch(url.toString(), {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) {
            return {
              status: "error" as const,
              message: `HubSpot said ${res.status} ${res.statusText}. Check the token and its company read scope, then try again.`,
              upserted,
            };
          }
          const body = (await res.json()) as {
            results?: Array<{
              id: string;
              properties?: Record<string, string | null>;
            }>;
            paging?: { next?: { after?: string } };
          };
          const results = body.results ?? [];
          for (const item of results) {
            const p = item.properties ?? {};
            const name = (p.name ?? "").trim();
            const phone = (p.phone ?? "").trim();
            if (!name || !phone) continue;
            const fields = {
              hubspotId: item.id,
              name,
              phone,
              address: (p.address ?? "").trim(),
              city: (p.city ?? "").trim(),
              state: (p.state ?? "").trim(),
              zip: (p.zip ?? "").trim(),
              email: (p.email ?? "").trim().toLowerCase(),
            };
            // Exact HubSpot id first; otherwise best identity score.
            // A row already linked to a different HubSpot company is
            // never stolen/renamed. Phone alone (40) is not enough
            // when names/addresses disagree — need a corroborating
            // name/email/address signal, or a unique phone.
            let match = existing.find((c) => c.hubspotId === item.id);
            if (!match) {
              const phoneOwners = existing.filter(
                (c) => digits(c.phone) === digits(phone) && digits(phone).length >= 7);
              let best: (typeof existing)[number] | undefined, bestScore = 0;
              for (const c of existing) {
                if (c.hubspotId && c.hubspotId !== item.id) continue;
                const score = identityScore(fields, c);
                if (score > bestScore) { bestScore = score; best = c; }
              }
              if (best && (bestScore >= 70 || (bestScore >= 40 && phoneOwners.length === 1)))
                match = best;
            }
            if (match) {
              const merged = {
                hubspotId: fields.hubspotId,
                // Never rename a row to a different practice name on
                // a weak match; exact-name matches keep HubSpot name.
                name: normName(fields.name) === normName(match.name) ? fields.name : match.name,
                phone: fields.phone,
                address: fields.address || match.address,
                city: fields.city || match.city,
                state: fields.state || match.state,
                zip: fields.zip || match.zip,
                email: fields.email || match.email,
              };
              await db.update(schema.companies).set(merged)
                .where(eq(schema.companies.id, match.id));
              Object.assign(match, merged);
            } else {
              const inserted = await db.insert(schema.companies).values({
                ...fields,
                dentist: "",
                specialty: "",
                status: "new",
                createdAt: Date.now(),
              }).returning();
              if (inserted[0]) existing.push(inserted[0]);
            }
            upserted++;
          }
          after = body.paging?.next?.after;
          if (!after) break;
        }

        const restored = await hubspotRestoreFromNotes(ctx, token);
        const stamp = new Date().toISOString();
        await db
          .insert(schema.settings)
          .values({ key: "hubspot_last_synced_at", value: stamp })
          .onConflictDoUpdate({
            target: schema.settings.key,
            set: { value: stamp },
          });
        ctx.invalidateQueries();
        return {
          status: "ok" as const,
          message: `Synced ${upserted} companies from HubSpot. Restored called status for ${restored.statuses} companies, ${restored.reminders} callback reminders, and ${restored.emails} email logs from HubSpot notes — already-called prospects stay out of the to-call queue and emailed history comes back too.`,
          upserted,
        };
      } catch (err) {
        return {
          status: "error" as const,
          message: `Couldn't reach HubSpot: ${err instanceof Error ? err.message : String(err)}`,
          upserted: 0,
        };
      }
    },
  }),
  testHubSpotSync: defineAction({
    description:
      "Tests the saved HubSpot key: counts companies in HubSpot and proves the note-push path by creating then deleting an unassociated test note (never attached to a prospect).",
    request: z.object({}),
    response: testSyncResponse,
    async handler(ctx): Promise<z.infer<typeof testSyncResponse>> {
      const token = await getSetting(ctx, "hubspot_token");
      const lastSyncedAt = await getSetting(ctx, "hubspot_last_synced_at");
      if (!token) {
        return {
          status: "not_connected" as const,
          message:
            "FAIL — no HubSpot key saved yet. Paste your key above, tap Save, then test again.",
          companiesInHubSpot: null,
          noteTest: "skipped" as const,
          lastSyncedAt,
        };
      }
      const headers = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };
      try {
        // 1) Key valid + company count in HubSpot.
        let after: string | undefined;
        let count = 0;
        for (let page = 0; page < 25; page++) {
          const url = new URL("https://api.hubapi.com/crm/v3/objects/companies");
          url.searchParams.set("properties", "name");
          url.searchParams.set("limit", "100");
          if (after) url.searchParams.set("after", after);
          const res = await fetch(url.toString(), { headers });
          if (!res.ok) {
            return {
              status: "error" as const,
              message: `FAIL — HubSpot rejected the key (${res.status}). Re-paste the full key and check Companies read/write scope.`,
              companiesInHubSpot: null,
              noteTest: "skipped" as const,
              lastSyncedAt,
            };
          }
          const body = (await res.json()) as {
            results?: unknown[];
            paging?: { next?: { after?: string } };
          };
          count += body.results?.length ?? 0;
          after = body.paging?.next?.after;
          if (!after) break;
        }
        // 2) Note-push path: create an UNASSOCIATED test note, delete it.
        let noteTest: "passed" | "failed" = "failed";
        let noteDetail = "";
        const createRes = await fetch(
          "https://api.hubapi.com/crm/v3/objects/notes",
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              properties: {
                hs_timestamp: Date.now(),
                hs_note_body:
                  "Dialer sync test — safe to delete. Not attached to any prospect.",
              },
            }),
          },
        );
        if (createRes.ok) {
          const created = (await createRes.json()) as { id?: string };
          if (created.id) {
            const delRes = await fetch(
              `https://api.hubapi.com/crm/v3/objects/notes/${created.id}`,
              { method: "DELETE", headers },
            );
            if (delRes.ok || delRes.status === 204) {
              noteTest = "passed";
            } else {
              noteDetail = ` Test note was created but HubSpot would not delete it (${delRes.status}); it is not attached to any prospect.`;
            }
          }
        } else {
          noteDetail = ` HubSpot rejected the test note (${createRes.status}).`;
        }
        const synced = lastSyncedAt
          ? ` Last synced ${new Date(lastSyncedAt).toLocaleString()}.`
          : " Not synced yet — tap Sync HubSpot now.";
        return {
          status: noteTest === "passed" ? ("ok" as const) : ("error" as const),
          message:
            noteTest === "passed"
              ? `PASS — key works, ${count} companies in HubSpot, and note push works (test note created and deleted, no prospect touched).${synced}`
              : `PARTIAL — key works and HubSpot has ${count} companies, but the note test did not pass.${noteDetail} Your next real call note is the proof to check.${synced}`,
          companiesInHubSpot: count,
          noteTest,
          lastSyncedAt,
        };
      } catch (err) {
        return {
          status: "error" as const,
          message: `FAIL — couldn't reach HubSpot: ${err instanceof Error ? err.message : String(err)}`,
          companiesInHubSpot: null,
          noteTest: "skipped" as const,
          lastSyncedAt,
        };
      }
    },
  }),
} satisfies ActionsModule;
