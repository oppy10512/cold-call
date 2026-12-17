CREATE TABLE bounced_emails (
  email TEXT PRIMARY KEY,
  bounced_at INTEGER,
  hubspot_company_id TEXT,
  hubspot_note_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
