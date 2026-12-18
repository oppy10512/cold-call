import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
Ban,
Bell,
Building2,
Check,
ChevronDown,
Clock,
Copy,
Download,
History,
ListChecks,
Mail,
MapPin,
NotebookPen,
Phone,
PhoneCall,
Plus,
RefreshCw,
Search,
Send,
Unplug,
Upload,
Voicemail,
} from "lucide-react";
import { api, type ApiRequest, type ApiResponse } from "./api";
import { FIELDS } from "./fields-data";


type Company = ApiResponse<typeof api, "getDialer">["companies"][number];
type Status = Company["status"];
type Outcome = ApiRequest<typeof api, "logCall">["outcome"];
type Reminder = ApiResponse<typeof api, "getDialer">["reminders"][number];

function presetDue(preset: string, custom: string): Date | null {
  const d = new Date();
  if (preset === "tomorrow_am") { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d; }
  if (preset === "tomorrow_pm") { d.setDate(d.getDate() + 1); d.setHours(14, 0, 0, 0); return d; }
  if (preset === "next_week") { d.setDate(d.getDate() + 7); d.setHours(9, 0, 0, 0); return d; }
  if (preset === "custom" && custom) { const c = new Date(custom); return isNaN(c.getTime()) ? null : c; }
  return null;
}
function fmtDue(iso: string): string {
  return new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
function ptDayKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function dayLabel(iso: string): string {
  const today = ptDayKey(new Date());
  const tomorrow = ptDayKey(new Date(Date.now() + 86400000));
  const key = ptDayKey(new Date(iso));
  if (key === today) return "Today";
  if (key === tomorrow) return "Tomorrow";
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" });
}
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const LIVE_PITCH =
  "Hi, this is Brian with Dental Supply USA here in Orange County. We supply dental practices with implants and bone grafting materials — the IZEN implant system, and AlloGraft Plus bone graft material — at professional pricing, usually well under what the big-name reps charge. I'm not asking you to switch your whole system on one call. I'd just like to send over our catalog and pricing, and if it beats what you're paying now, we earn a shot at your next case. Who handles the ordering for implants and grafting materials at your office?";

const VOICEMAIL_PITCH =
  "Hi, this is Brian with Dental Supply USA, 714-864-1791. We supply implants and bone graft material to practices here in Orange County at professional pricing. I'll send our catalog by email — if our pricing beats your current supplier, I'd love a shot at your next case. Thanks.";

// --- Email via Gmail -------------------------------------------------------
// Brian asked for Gmail specifically, not the device's default mail app.
// Gmail's web compose URL pre-fills recipient, subject, and body; Brian
// reviews it in Gmail and hits Send there.
const INTRO_SUBJECT = "Dental Supply USA \u2014 introduction, implants & bone graft pricing";

// Brian's locked catalog order (Alta Dental draft, Dec 17, 2026). Gmail
// compose URLs cannot attach files, so the dialer serves the real
// both-numbers PDFs for download and Brian attaches them in Gmail in
// this order before hitting Send.
const CATALOGS = [
  { name: "Dental Supply USA sp - AlloBone Plus Special Pricing.pdf", href: "/catalogs/1" },
  { name: "Dental Supply USA Catalog full 2026.pdf", href: "/catalogs/2" },
  { name: "Implant-catalog.pdf", href: "/catalogs/3" },
] as const;

function introBody(greeting: string): string {
  return [
    greeting,
    "",
    "Brian Oppenheimer with Dental Supply USA. We supply bone grafting materials practices need after extractions \u2014 AlloBone Plus, AlloMix, SurFuse and membranes \u2014 plus IZEN/ZENEX implants as a backup line.",
    "",
    "Retail pricing is in the attached catalogs, and bulk pricing is flexible. I attached our implant catalog, 2026 biologics catalog, and AlloBone special pricing \u2014 three catalogs in one.",
    "",
    "Happy to quote what you use most, no pressure.",
    "",
    "Brian M Oppenheimer",
    "Dental Supply USA",
    "909-255-6822",
    "4dentalsupply.usa@gmail.com",
    "",
    "Mitchell Kim",
    "Dental Supply USA",
    "714-864-1791",
    "4dentalsupply.usa@gmail.com",
  ].join("\n");
}

function defaultEmailSubject(_company?: Pick<Company, "name">): string {
  return INTRO_SUBJECT;
}

function defaultEmailBody(company: Pick<Company, "name" | "dentist">): string {
  return introBody(`Hi ${company.name} team,`);
}

function CatalogAttachStep() {
  return (
    <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] p-3">
      <p className="text-sm font-extrabold">Step 1 \u2014 download the 3 catalogs</p>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Gmail can&apos;t attach them automatically. Download all 3, then in Gmail attach them in this exact order before you hit Send:
      </p>
      <ol className="mt-2 space-y-2">
        {CATALOGS.map((c, i) => (
          <li key={c.name}>
            <a
              href={c.href}
              download={c.name}
              aria-label={`Download catalog ${i + 1} of 3: ${c.name}`}
              className="flex min-h-12 items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-bold"
            >
              <Download className="h-5 w-5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{i + 1}. {c.name}</span>
            </a>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm font-extrabold">Step 2 \u2014 open Gmail compose below, attach the 3 catalogs in that order, then Send.</p>
    </div>
  );
}

function gmailComposeUrl(to: string, subject: string, body: string): string {
  const url = new URL("https://mail.google.com/mail/");
  url.searchParams.set("view", "cm");
  url.searchParams.set("fs", "1");
  url.searchParams.set("to", to);
  url.searchParams.set("su", subject);
  url.searchParams.set("body", body);
  return url.toString();
}

function gmailBccUrl(bccList: string[], subject: string, body: string): string {
  const url = new URL("https://mail.google.com/mail/");
  url.searchParams.set("view", "cm");
  url.searchParams.set("fs", "1");
  // Gmail needs a To field to open cleanly in some browsers; BCC carries the real recipients.
  // Leaving To blank still opens compose with BCC filled — practices don't see each other.
  url.searchParams.set("bcc", bccList.join(","));
  url.searchParams.set("su", subject);
  url.searchParams.set("body", body);
  return url.toString();
}

function bulkEmailSubject(): string {
  return INTRO_SUBJECT;
}

function bulkEmailBody(): string {
  return introBody("Hi there,");
}

function personalizedFromBulk(
  templateSubject: string,
  templateBody: string,
  company: Pick<Company, "name">,
): { subject: string; body: string } {
  const subject = templateSubject.includes("{practice}")
    ? templateSubject.replaceAll("{practice}", company.name)
    : templateSubject;
  const body = templateBody
    .replaceAll("{practice}", company.name)
    .replace(/^Hi there,/i, `Hi ${company.name} team,`);
  return { subject, body };
}

const STATUS_LABEL: Record<Status, string> = {
  new: "To call",
  called: "Called",
  callback: "Callback",
  interested: "Interested",
  not_interested: "Not interested",
  do_not_call: "Do not call",
};

const STATUS_RANK: Record<Status, number> = {
  new: 0,
  callback: 1,
  called: 2,
  interested: 3,
  not_interested: 4,
  do_not_call: 5,
};

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "spoke", label: "Spoke with them" },
  { value: "interested", label: "Interested" },
  { value: "callback", label: "Call back later" },
  { value: "voicemail", label: "Left voicemail" },
  { value: "no_answer", label: "No answer" },
  { value: "not_interested", label: "Not interested" },
  { value: "wrong_number", label: "Wrong number" },
  { value: "do_not_call", label: "Do not call" },
];

const OUTCOME_LABEL: Record<Outcome, string> = Object.fromEntries(
  OUTCOMES.map((o) => [o.value, o.label]),
) as Record<Outcome, string>;

function telHref(phone: string): string {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return d.length === 10 ? `tel:+1${d}` : `tel:${d}`;
}

// Google Voice on the web opens its calls page with the number pre-filled
// via the a=nc ("new call") parameter — that's the desktop route, since a
// computer has no phone dialer for a tel: link to hand off to.
function googleVoiceHref(phone: string): string {
  const d = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const full = d.length === 10 ? `+1${d}` : `+${d}`;
  return `https://voice.google.com/calls?a=nc,${encodeURIComponent(full)}`;
}

// Best-effort "is this a phone" check: a mobile user agent, or a
// touch-first device at phone width. When it guesses wrong, both call
// routes are still on screen, so the other one is one tap away.
function detectPhone(): boolean {
  if (typeof window === "undefined") return false;
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || "")) {
    return true;
  }
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  return coarse && window.innerWidth <= 820;
}

// A plain tel: link navigated inside this app's embedded frame can get
// swallowed by the host webview — the tap lands but no dialer ever opens.
// Targeting the top-level frame hands the tel: URL to the phone itself,
// which is what actually launches the dialer / Google Voice app. The click
// handler is a second path for webviews that ignore the target: it asks
// the top frame to navigate to the tel: URL directly.
function dialTopFrame(phone: string) {
  const href = telHref(phone);
  try {
    if (window.top) {
      window.top.location.href = href;
      return;
    }
  } catch {
    // Cross-origin top access can throw in some webviews; fall through.
  }
  window.location.href = href;
}

// Opening Google Voice has the same trap, and it bit twice: a plain
// target="_blank" link inside this app's embedded frame can be swallowed
// by the host — the tap lands, no tab ever opens, nothing happens. So the
// call button does not rely on the link alone. It first tries a real
// window.open from the tap; if the frame blocks that (returns null or
// throws), it navigates the top-level window to Google Voice instead,
// which the host cannot silently swallow. Either way the tap visibly
// goes somewhere.
function openExternal(url: string): "tab" | "window" {
  try {
    const win = window.open(url, "_blank");
    if (win) {
      try {
        win.focus();
      } catch {
        // The tab opened; focusing it is best-effort.
      }
      return "tab";
    }
  } catch {
    // Popup blocked by the frame; fall through to top navigation.
  }
  try {
    if (window.top && window.top !== window) {
      window.top.location.href = url;
      return "window";
    }
  } catch {
    // Cross-origin top access can throw in some webviews; fall through.
  }
  window.location.href = url;
  return "window";
}

// The tap-to-call control. Offers both routes, ordered by device: on a
// phone the big button hands off via tel: and Google Voice on the web is
// the secondary route; on a computer it's the other way around. The
// Google Voice route is a button that forces the open (new tab, falling
// back to taking over this window) instead of a plain new-tab link the
// host frame can swallow, and a copy-number button sits beside it so the
// number can always be pasted into Google Voice by hand if the pre-fill
// doesn't carry. Every tap leaves a visible note about what happened.
function CallLink({
  phone,
  name,
  variant,
}: {
  phone: string;
  name: string;
  variant: "hero" | "icon";
}) {
  const [isPhone] = useState(detectPhone);
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  const openGoogleVoice = () => {
    const where = openExternal(googleVoiceHref(phone));
    setNote(
      where === "tab"
        ? `Google Voice opened in a new tab with ${phone} filled in — press the call button there and it goes out on your Google Voice number. If the number isn't filled in, come back here and tap Copy number, then paste it in.`
        : `Google Voice is opening in this window with ${phone} filled in — press the call button there. Use your browser's Back button to return to your list afterwards.`,
    );
  };

  const copyNumber = async () => {
    const text = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    const full = text.length === 10 ? `+1${text}` : phone;
    try {
      await navigator.clipboard.writeText(full);
      setCopied(true);
      setNote(
        `Copied ${phone}. Paste it into Google Voice's number box and press call.`,
      );
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setNote(
        `Couldn't copy automatically — the number is ${phone}. Type or paste it into Google Voice's number box.`,
      );
    }
  };

  const gvButton = (className: string, children: ReactNode) => (
    <button
      type="button"
      aria-label={`Call ${name} at ${phone} with Google Voice`}
      onClick={openGoogleVoice}
      className={className}
    >
      {children}
    </button>
  );

  const telLink = (className: string, children: ReactNode) => (
    <a
      href={telHref(phone)}
      target="_top"
      rel="noreferrer"
      aria-label={`Call ${name} at ${phone}`}
      onClick={(e) => {
        e.preventDefault();
        setNote(`Handing ${phone} to your phone's dialer…`);
        dialTopFrame(phone);
      }}
      className={className}
    >
      {children}
    </a>
  );

  if (variant === "icon") {
    const cls =
      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]";
    const icon = <Phone className="h-5 w-5" aria-hidden />;
    return isPhone ? telLink(cls, icon) : gvButton(cls, icon);
  }

  const bigCls =
    "mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] active:opacity-90";
  const smallCls =
    "mt-2 block w-full text-center text-sm font-semibold text-[var(--dim)] underline decoration-dotted underline-offset-2";
  return (
    <div>
      {isPhone ? (
        <>
          {telLink(bigCls, (
            <>
              <Phone className="h-6 w-6" aria-hidden />
              <span className="font-mono tracking-tight">{phone}</span>
            </>
          ))}
          {gvButton(smallCls, "On a computer instead? Call with Google Voice on the web")}
        </>
      ) : (
        <>
          {gvButton(bigCls, (
            <>
              <Phone className="h-6 w-6" aria-hidden />
              <span>
                Call with Google Voice
                <span className="ml-2 font-mono tracking-tight">{phone}</span>
              </span>
            </>
          ))}
          {telLink(smallCls, "On your phone instead? Call with the phone dialer")}
        </>
      )}
      <button
        type="button"
        onClick={() => void copyNumber()}
        aria-label={`Copy the phone number for ${name}`}
        className="mx-auto mt-2 flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold"
      >
        {copied ? (
          <Check className="h-4 w-4 text-[var(--go)]" aria-hidden />
        ) : (
          <Copy className="h-4 w-4" aria-hidden />
        )}
        {copied ? "Copied" : "Copy number"}
      </button>
      {note ? (
        <p className="mt-2 text-center text-xs font-medium" aria-live="polite">
          {note}
        </p>
      ) : (
        <p className="mt-2 text-center text-xs text-[var(--dim)]">
          {isPhone
            ? "Tap to dial — the call opens in your phone's dialer, so with Google Voice set as your calling app it goes out on your Google Voice number."
            : "Tap Call and Google Voice opens with the number filled in, ready to call from your Google Voice number. If it ever opens without the number, tap Copy number and paste it in."}
        </p>
      )}
    </div>
  );
}

// Email via Gmail — hero composer (Up Next card) and list icon.
// Both open Gmail's compose view in a new tab/window (via openExternal,
// which falls back to taking over the window if the frame blocks a new
// tab) pre-filled with the practice's email, subject, and pitch body.
// No default-mail-app links anywhere — Brian asked for Gmail specifically.
function EmailComposer({
  company,
  onLogEmail,
}: {
  company: Company;
  onLogEmail: (companyId: number, subject: string, body: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState(() => defaultEmailSubject(company));
  const [body, setBody] = useState(() => defaultEmailBody(company));
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState<"email" | "message" | null>(null);

  if (!company.email.trim()) {
    return (
      <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-2.5 text-center text-sm text-[var(--dim)]">
        No email on file for this practice — phone is the way to reach them.
      </p>
    );
  }

  if (company.emailBounced) {
    return (
      <p className="mt-3 rounded-[var(--radius)] border border-dashed border-[var(--border)] px-3 py-2.5 text-center text-sm text-[var(--dim)]">
        <span className="font-mono">{company.email}</span> came back returned/undeliverable, so it&apos;s excluded from Send All and email here is off — phone is the way to reach them.
      </p>
    );
  }

  const openGmail = () => {
    const where = openExternal(gmailComposeUrl(company.email.trim(), subject.trim(), body));
    onLogEmail(company.id, subject.trim(), body);
    setNote(
      where === "tab"
        ? `Gmail opened in a new tab to ${company.email} with the intro filled in — attach the 3 catalogs in order, then hit Send in Gmail. Logged here as emailed.`
        : `Gmail is opening in this window to ${company.email} with the intro filled in — attach the 3 catalogs in order, then hit Send in Gmail. Use Back to return to your list. Logged here as emailed.`,
    );
  };

  const copyText = async (kind: "email" | "message", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setNote(kind === "email" ? `Copied ${company.email}.` : "Copied the email message — paste it into Gmail if you need to.");
      window.setTimeout(() => setCopied(null), 2500);
    } catch {
      setNote(kind === "email" ? `The email is ${company.email}.` : "Couldn't copy automatically — select the message text above and copy it by hand.");
    }
  };

  return (
    <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Email ${company.name} at ${company.email} with Gmail`}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--text)] px-4 py-3.5 text-base font-extrabold text-[var(--bg)] active:opacity-90"
      >
        <Mail className="h-6 w-6" aria-hidden />
        <span>
          Email with Gmail
          <span className="ml-2 break-all font-mono text-sm font-semibold tracking-tight">{company.email}</span>
        </span>
      </button>
      {company.emailCount > 0 && (
        <p className="px-3 pt-2 text-center text-xs text-[var(--dim)]">
          Emailed {company.emailCount}× before
          {company.lastEmailedAt ? ` — last ${new Date(company.lastEmailedAt).toLocaleDateString([], { month: "short", day: "numeric" })}` : ""}
        </p>
      )}
      {open && (
        <div className="p-3 pt-2">
          <p className="text-sm text-[var(--dim)]">
            Same intro as sending through Muse. Edit anything here first — Gmail will use exactly what's below, then attach the 3 catalogs in Gmail.
          </p>
          <label htmlFor={`email-to-${company.id}`} className="mt-3 block text-sm font-bold">To</label>
          <input id={`email-to-${company.id}`} value={company.email} readOnly className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2 font-mono text-sm" />
          <label htmlFor={`email-subject-${company.id}`} className="mt-3 block text-sm font-bold">Subject</label>
          <input
            id={`email-subject-${company.id}`}
            {...FIELDS.logEmail.subject}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5"
          />
          <label htmlFor={`email-body-${company.id}`} className="mt-3 block text-sm font-bold">Message — the intro, ready to send</label>
          <textarea
            id={`email-body-${company.id}`}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={11}
            className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5 text-[15px] leading-relaxed"
          />
          <CatalogAttachStep />
          <button
            type="button"
            onClick={openGmail}
            aria-label={`Open Gmail to email ${company.name}`}
            className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] active:opacity-90"
          >
            <Send className="h-6 w-6" aria-hidden /> Step 2: Open Gmail compose — attach 3 catalogs &amp; send
          </button>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button type="button" onClick={() => void copyText("email", company.email)} aria-label={`Copy email address for ${company.name}`} className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold">
              {copied === "email" ? <Check className="h-4 w-4 text-[var(--go)]" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied === "email" ? "Copied" : "Copy email"}
            </button>
            <button type="button" onClick={() => void copyText("message", `Subject: ${subject}\n\n${body}`)} aria-label={`Copy email message for ${company.name}`} className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold">
              {copied === "message" ? <Check className="h-4 w-4 text-[var(--go)]" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied === "message" ? "Copied" : "Copy message"}
            </button>
          </div>
          {note && <p className="mt-2 text-center text-xs font-medium" aria-live="polite">{note}</p>}
        </div>
      )}
      {!open && note && <p className="px-3 pb-3 text-center text-xs font-medium" aria-live="polite">{note}</p>}
    </div>
  );
}

function EmailIconButton({
  company,
  onLogEmail,
}: {
  company: Company;
  onLogEmail: (companyId: number, subject: string, body: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (!company.email.trim()) return null;
  if (company.emailBounced) {
    return (
      <button
        type="button"
        disabled
        aria-label={`Email disabled for ${company.name} — ${company.email} came back returned`}
        title={`Returned/undeliverable — ${company.email} is excluded from email`}
        className="flex h-11 w-11 shrink-0 cursor-not-allowed items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-[var(--dim)] opacity-50"
      >
        <Mail className="h-5 w-5" aria-hidden />
      </button>
    );
  }
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Email ${company.name} at ${company.email} with Gmail`}
        title={`Email with Gmail — ${company.email}`}
        onClick={() => setOpen((v) => !v)}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
      >
        <Mail className="h-5 w-5" aria-hidden />
      </button>
      {open && (
        <div className="order-last w-full basis-full">
          <EmailComposer company={company} onLogEmail={onLogEmail} />
        </div>
      )}
    </>
  );
}

type ProspectRow = ApiRequest<typeof api, "importProspects">["rows"][number];

// Minimal RFC-4180-style CSV parser: handles quoted fields, embedded
// commas/quotes, and CRLF line endings.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, keyof ProspectRow> = {
  companyname: "name",
  name: "name",
  practice: "name",
  practicename: "name",
  streetaddress: "address",
  address: "address",
  city: "city",
  stateregion: "state",
  state: "state",
  postalcode: "zip",
  zip: "zip",
  zipcode: "zip",
  phonenumber: "phone",
  phone: "phone",
  dentists: "dentist",
  dentist: "dentist",
  doctor: "dentist",
  doctorname: "dentist",
  specialtytype: "specialty",
  specialty: "specialty",
  email: "email",
};

// Parses a prospect CSV. Recognizes the HubSpot export headers (Company
// name, Street Address, City, State/Region, Postal Code, Phone Number,
// Dentist(s), Specialty / Type, Email) and common variants; without a
// recognizable header row it falls back to that same column order.
function parseProspectCsv(text: string): ProspectRow[] {
  const table = parseCsv(text);
  if (table.length === 0) return [];
  const firstRow = table[0] ?? [];
  const headerMap = new Map<number, keyof ProspectRow>();
  firstRow.forEach((cell, idx) => {
    const key = HEADER_ALIASES[cell.trim().toLowerCase().replace(/[^a-z]/g, "")];
    if (key) headerMap.set(idx, key);
  });
  const hasHeader = headerMap.size >= 2;
  const order: (keyof ProspectRow)[] = [
    "name",
    "address",
    "city",
    "state",
    "zip",
    "phone",
    "dentist",
    "specialty",
    "email",
  ];
  const dataRows = hasHeader ? table.slice(1) : table;
  const out: ProspectRow[] = [];
  for (const cells of dataRows) {
    const row: Record<string, string> = {};
    cells.forEach((cell, idx) => {
      const key = hasHeader ? headerMap.get(idx) : order[idx];
      if (key) row[key] = cell.trim().slice(0, 300);
    });
    const name = row.name ?? "";
    const phone = row.phone ?? "";
    if (!name || phone.replace(/\D/g, "").length < 7) continue;
    out.push({
      name,
      phone,
      address: row.address ?? "",
      city: row.city ?? "",
      state: row.state ?? "",
      zip: row.zip ?? "",
      dentist: row.dentist ?? "",
      specialty: row.specialty ?? "",
      email: row.email ?? "",
    });
  }
  return out.slice(0, 1000);
}

function statusBadgeClass(status: Status): string {
  switch (status) {
    case "interested":
      return "bg-[var(--go)] text-white";
    case "callback":
      return "bg-amber-500 text-white";
    case "do_not_call":
    case "not_interested":
      return "bg-[var(--text)] text-[var(--bg)]";
    case "called":
      return "bg-[var(--border)] text-[var(--text)]";
    default:
      return "bg-[var(--accent)] text-[var(--on-accent)]";
  }
}

export function App() {
  const queryClient = useQueryClient();
  const dialer = useQuery({ queryKey: ["dialer"], queryFn: () => api.getDialer({}) });
  const recent = useQuery({
    queryKey: ["recent-calls"],
    queryFn: () => api.listRecentCalls({ limit: 30 }),
  });
  const recentEmails = useQuery({
    queryKey: ["recent-emails"],
    queryFn: () => api.listRecentEmails({ limit: 30 }),
  });

  const [sessionDone, setSessionDone] = useState<number[]>([]);
  const [focusId, setFocusId] = useState<number | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [note, setNote] = useState("");
  const [reminderPreset, setReminderPreset] = useState("none");
  const [reminderCustom, setReminderCustom] = useState("");
  const [reminderContact, setReminderContact] = useState("");
  const [editingReminder, setEditingReminder] = useState<number | null>(null);
  const [editDue, setEditDue] = useState("");
  const [notifPerm, setNotifPerm] = useState<string>(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
  const notifiedRef = useRef<Set<number>>(new Set());
  const [nowTick, setNowTick] = useState(Date.now());
  const [logError, setLogError] = useState("");
  const [pitchTab, setPitchTab] = useState<"live" | "voicemail">("live");
  const [search, setSearch] = useState("");
  const [city, setCity] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | Status>("all");
  const [showAll, setShowAll] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [token, setToken] = useState("");
  const [tokenError, setTokenError] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const [addMessage, setAddMessage] = useState("");
  const [csvMessage, setCsvMessage] = useState("");
  const [exportError, setExportError] = useState("");
  // --- Send-all email state ---
  const [showBulk, setShowBulk] = useState(false);
  const [bulkMode, setBulkMode] = useState<"bcc" | "personal">("bcc");
  const [bulkScope, setBulkScope] = useState<"all" | "not_emailed" | "filtered">("not_emailed");
  const [bulkSubject, setBulkSubject] = useState(() => bulkEmailSubject());
  const [bulkBody, setBulkBody] = useState(() => bulkEmailBody());
  const [bulkBccBatch, setBulkBccBatch] = useState(0);
  const [bulkPersonalIdx, setBulkPersonalIdx] = useState(0);
  const [bulkSentCount, setBulkSentCount] = useState(0);
  const [bulkNote, setBulkNote] = useState("");
  const [bulkStarted, setBulkStarted] = useState(false);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["dialer"] });
    void queryClient.invalidateQueries({ queryKey: ["recent-calls"] });
    void queryClient.invalidateQueries({ queryKey: ["recent-emails"] });
  };

  const logEmailMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "logEmail">) =>
      await api.logEmail(args),
    onSuccess: invalidate,
    onError: () => {
      // Opening Gmail already happened; a logging hiccup shouldn't
      // block Brian. The count just won't tick up this time.
    },
  });
  const handleLogEmail = (companyId: number, subject: string, body = "") => {
    logEmailMut.mutate({ companyId, subject, body });
  };

  const logBulkMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "logBulkEmail">) =>
      await api.logBulkEmail(args),
    onSuccess: invalidate,
    onError: () => {
      // Gmail already opened; logging is best-effort like single emails.
    },
  });

  const importMut = useMutation({
    mutationFn: async () => await api.importCompanies({}),
    onSuccess: invalidate,
    onError: (e) => setLogError(e instanceof Error ? e.message : String(e)),
  });

  const logMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "logCall">) =>
      await api.logCall(args),
    onSuccess: (_data, args) => {
      setSessionDone((prev) => [...prev, args.companyId]);
      setOutcome(null);
      setNote("");
      setReminderPreset("none");
      setReminderCustom("");
      setReminderContact("");
      setLogError("");
      setFocusId(null);
      invalidate();
    },
    onError: (e) => setLogError(e instanceof Error ? e.message : String(e)),
  });

  const reminderMut = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => await fn(),
    onSuccess: invalidate,
    onError: (e) => setLogError(e instanceof Error ? e.message : String(e)),
  });

  const statusMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "setCompanyStatus">) =>
      await api.setCompanyStatus(args),
    onSuccess: invalidate,
    onError: (e) => setLogError(e instanceof Error ? e.message : String(e)),
  });

  const skipMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "skipCompany">) =>
      await api.skipCompany(args),
    onSuccess: () => {
      setFocusId(null);
      setOutcome(null);
      setNote("");
      invalidate();
    },
    onError: (e) => setLogError(e instanceof Error ? e.message : String(e)),
  });

  const addMut = useMutation({
    mutationFn: async (args: ApiRequest<typeof api, "addCompany">) =>
      await api.addCompany(args),
    onSuccess: (data) => {
      setAddMessage(data.message);
      if (data.status === "added") invalidate();
    },
    onError: (e) => setAddMessage(e instanceof Error ? e.message : String(e)),
  });

  const importCsvMut = useMutation({
    mutationFn: async (rows: ApiRequest<typeof api, "importProspects">["rows"]) =>
      await api.importProspects({ rows }),
    onSuccess: (data) => {
      setCsvMessage(
        `Imported ${data.inserted} new ${data.inserted === 1 ? "prospect" : "prospects"}` +
          (data.duplicates > 0
            ? ` — skipped ${data.duplicates} duplicate${data.duplicates === 1 ? "" : "s"} already on the list (${data.duplicateNames.join(", ")}${data.duplicates > data.duplicateNames.length ? ", …" : ""}).`
            : "."),
      );
      if (data.inserted > 0) invalidate();
    },
    onError: (e) => setCsvMessage(e instanceof Error ? e.message : String(e)),
  });

  const exportMut = useMutation({
    mutationFn: async () => await api.exportProspects({}),
    onSuccess: (data) => {
      setExportError("");
      const blob = new Blob([data.csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dental-prospects-for-hubspot.csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    onError: (e) => setExportError(e instanceof Error ? e.message : String(e)),
  });

  const syncMut = useMutation({
    mutationFn: async () => await api.syncHubSpot({}),
    onSuccess: (data) => {
      setSyncMessage(data.message);
      invalidate();
    },
    onError: (e) => setSyncMessage(e instanceof Error ? e.message : String(e)),
  });

  const [testMessage, setTestMessage] = useState("");
  const testSyncMut = useMutation({
    mutationFn: async () => await api.testHubSpotSync({}),
    onSuccess: (data) => setTestMessage(data.message),
    onError: (e) =>
      setTestMessage(
        `FAIL — ${e instanceof Error ? e.message : String(e)}`,
      ),
  });

  const tokenMut = useMutation({
    mutationFn: async () => await api.saveHubSpotToken({ token: token.trim() }),
    onSuccess: () => {
      setToken("");
      setTokenError("");
      setSyncMessage("Key saved — syncing with HubSpot now…");
      invalidate();
      // Saving the key kicks off a sync right away, so there's no
      // second button to hunt for.
      syncMut.mutate();
    },
    onError: (e) => setTokenError(e instanceof Error ? e.message : String(e)),
  });

  const disconnectMut = useMutation({
    mutationFn: async () => await api.disconnectHubSpot({}),
    onSuccess: () => {
      setSyncMessage("");
      invalidate();
    },
    onError: (e) => setSyncMessage(e instanceof Error ? e.message : String(e)),
  });

  // Live sync progress: while a sync/test runs, poll the server for
  // which stage it's in and tick an elapsed timer, so Brian can see
  // it's working (and how long it's been) instead of a bare spinner
  // that looks stuck. Library v18.
  const syncBusy = syncMut.isPending || testSyncMut.isPending;
  const [syncStartedAt, setSyncStartedAt] = useState<number | null>(null);
  const [syncElapsed, setSyncElapsed] = useState(0);
  useEffect(() => {
    if (syncBusy) {
      setSyncStartedAt((prev) => prev ?? Date.now());
    } else {
      setSyncStartedAt(null);
      setSyncElapsed(0);
    }
  }, [syncBusy]);
  useEffect(() => {
    if (syncStartedAt == null) return;
    const tick = () =>
      setSyncElapsed(Math.floor((Date.now() - syncStartedAt) / 1000));
    tick();
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, [syncStartedAt]);
  const syncProgress = useQuery({
    queryKey: ["sync-progress"],
    queryFn: () => api.getSyncProgress({}),
    enabled: syncBusy,
    refetchInterval: syncBusy ? 1000 : false,
  });
  const syncStage =
    syncBusy &&
    syncProgress.data?.stage &&
    syncStartedAt != null &&
    syncProgress.data.updatedAt >= syncStartedAt - 2000
      ? syncProgress.data
      : null;
  const syncProgressBox = syncBusy ? (
    <div
      className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5"
      role="status"
      aria-live="polite"
      aria-label="HubSpot sync progress"
    >
      <p className="text-sm font-extrabold">
        {syncStage
          ? `${syncStage.stage} — ${syncElapsed}s`
          : `Syncing with HubSpot — ${syncElapsed}s`}
      </p>
      <p className="mt-0.5 text-sm text-[var(--dim)]">
        {syncStage?.detail ?? "Starting…"}{" "}
        It&apos;s working — don&apos;t refresh or tap Sync again. A full sync
        usually takes a few seconds; if HubSpot doesn&apos;t answer, this
        stops with a clear error instead of spinning.
      </p>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]"
        aria-hidden
      >
        <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--accent)]" />
      </div>
    </div>
  ) : null;

  const companies = useMemo(
    () => dialer.data?.companies ?? [],
    [dialer.data],
  );
  const queue = useMemo(
    () =>
      [...companies].sort(
        (a, b) =>
          STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
          // Skipped practices come back after un-skipped ones,
          // oldest skip first; skipping again pushes it later.
          Number(Boolean(a.skippedAt)) - Number(Boolean(b.skippedAt)) ||
          (a.skippedAt && b.skippedAt
            ? a.skippedAt.localeCompare(b.skippedAt)
            : 0) ||
          a.name.localeCompare(b.name),
      ),
    [companies],
  );
  const upNext = useMemo(() => {
    if (focusId != null) {
      return companies.find((c) => c.id === focusId) ?? null;
    }
    // Up Next is only a queue-eligible untouched practice: server
    // grouping excludes every duplicate variant of a called/emailed
    // practice and queues untouched groups exactly once.
    return (
      queue.find(
        (c) => !sessionDone.includes(c.id) && c.queueEligible && c.status === "new",
      ) ?? null
    );
  }, [queue, companies, sessionDone, focusId]);

  const cities = useMemo(
    () =>
      [...new Set(companies.map((c) => c.city).filter(Boolean))].sort(),
    [companies],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const reminderCompanyIds = new Set((dialer.data?.reminders ?? []).map((r) => r.companyId));
    return queue.filter((c) => {
      if (statusFilter === "callback") {
        if (c.status !== "callback" && !reminderCompanyIds.has(c.id)) return false;
      } else if (statusFilter === "new") {
        if (!c.queueEligible) return false;
      } else if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (city !== "all" && c.city !== city) return false;
      if (
        q &&
        !`${c.name} ${c.city} ${c.specialty} ${c.dentist}`
          .toLowerCase()
          .includes(q)
      )
        return false;
      return true;
    });
  }, [queue, search, city, statusFilter, dialer.data?.reminders]);

  const visibleList = showAll ? filtered : filtered.slice(0, 60);
  const stats = dialer.data?.stats;
  const hubspot = dialer.data?.hubspot;
  const reminders: Reminder[] = dialer.data?.reminders ?? [];
  const dueReminders = reminders.filter((r) => new Date(r.dueAt).getTime() <= nowTick);
  // Day-based list (Brian): main list is TODAY's callbacks (Pacific).
  // Future days get their own labeled sections, never mixed into today.
  // Unfinished overdue from earlier days stays in a small Overdue
  // section so nothing is silently lost.
  const todayKey = ptDayKey(new Date(nowTick));
  const overdueReminders = reminders.filter((r) => ptDayKey(new Date(r.dueAt)) < todayKey);
  const todayReminders = reminders.filter((r) => ptDayKey(new Date(r.dueAt)) === todayKey);
  const futureGroups = useMemo(() => {
    const groups = new Map<string, Reminder[]>();
    for (const r of reminders) {
      const key = ptDayKey(new Date(r.dueAt));
      if (key <= todayKey) continue;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reminders.map((r) => r.id).join(","), todayKey]);

  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    for (const r of dueReminders) {
      if (notifiedRef.current.has(r.id)) continue;
      notifiedRef.current.add(r.id);
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        try {
          new Notification(`Call back ${r.companyName}`, {
            body: `${r.phone}${r.contact ? ` — ask for ${r.contact}` : ""}${r.note ? ` — ${r.note}` : ""}`,
          });
        } catch { /* banner still shows */ }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dueReminders.map((r) => r.id).join(",")]);

  // --- Send-all computations ---
  // Bulk queue: dedupe by normalized email — same address exactly once,
  // even if several HubSpot companies share it. Not-emailed excludes an
  // address if ANY company sharing it was already emailed.
  // Returned/undeliverable addresses (from Brian's inbox, restored on
  // HubSpot sync from [dialer-bounced] tags) are excluded from EVERY
  // Send All queue — not-emailed default, all-with-email, filtered,
  // BCC and personalized alike. A shared address is out if any record
  // sharing it bounced (the address itself is what's bounced). The
  // companies stay on the call list untouched. Library v19.
  const dedupeByEmail = (list: Company[]) => {
    const seen = new Set<string>(); const out: Company[] = [];
    for (const c of list) {
      const e = c.email.trim().toLowerCase();
      if (!e.includes("@") || seen.has(e)) continue;
      seen.add(e); out.push(c);
    }
    return out;
  };
  const bouncedEmailSet = useMemo(
    () => new Set((dialer.data?.bouncedEmails ?? []).map((e) => e.trim().toLowerCase())),
    [dialer.data],
  );
  const excludeBounced = (list: Company[]) =>
    list.filter((c) => {
      const email = c.email.trim().toLowerCase();
      return email.includes("@") && !bouncedEmailSet.has(email) && !c.emailBounced;
    });
  const dedupedWithEmailList = useMemo(
    () => dedupeByEmail(companies.filter((c) => c.email.trim().length > 3)),
    [companies],
  );
  const withEmailList = useMemo(
    () => excludeBounced(dedupedWithEmailList),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dedupedWithEmailList, bouncedEmailSet],
  );
  // How many bounced addresses were actually kept out of the queue.
  const bouncedExcludedList = useMemo(
    () =>
      dedupedWithEmailList
        .map((c) => c.email.trim().toLowerCase())
        .filter((email) => bouncedEmailSet.has(email)),
    [dedupedWithEmailList, bouncedEmailSet],
  );
  const notEmailedList = useMemo(() => {
    const emailed = new Set(companies.filter((c) => c.emailCount > 0).map((c) => c.email.trim().toLowerCase()));
    return withEmailList.filter((c) => !emailed.has(c.email.trim().toLowerCase()));
  }, [withEmailList, companies]);
  const filteredWithEmailList = useMemo(
    () => excludeBounced(dedupeByEmail(filtered.filter((c) => c.email.trim().length > 3))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, bouncedEmailSet],
  );
  const bulkList = useMemo(() => {
    if (bulkScope === "not_emailed") return notEmailedList;
    if (bulkScope === "filtered") return filteredWithEmailList;
    return withEmailList;
  }, [bulkScope, notEmailedList, filteredWithEmailList, withEmailList]);
  const BCC_BATCH_SIZE = 50;
  const bulkBatches = useMemo(() => {
    const out: Company[][] = [];
    for (let i = 0; i < bulkList.length; i += BCC_BATCH_SIZE) {
      out.push(bulkList.slice(i, i + BCC_BATCH_SIZE));
    }
    return out;
  }, [bulkList]);
  const currentBccBatch = bulkBatches[Math.min(bulkBccBatch, Math.max(0, bulkBatches.length - 1))] ?? [];
  const currentPersonal = bulkList[bulkPersonalIdx] ?? null;

  // One tap on Send All genuinely starts the run: it opens the panel AND
  // immediately opens Gmail for the first step — the first BCC batch in the
  // default fast mode, or the first practice if personalized mode is active —
  // logging that step and advancing the counters, exactly like tapping the
  // in-panel batch/practice button would. Gmail still needs Brian to hit
  // Send there; the run then continues from the next batch/practice.
  const startBulkRunAll = () => {
    const list = notEmailedList;
    setShowBulk(true);
    setBulkScope("not_emailed");
    setBulkStarted(true);
    setBulkBccBatch(0);
    setBulkPersonalIdx(0);
    setBulkSentCount(0);
    setBulkNote(
      list.length === 0
        ? "No practices with an email yet \u2014 add an email address to a practice first, then Send All can start."
        : `Step 1: download the 3 catalogs below. Step 2: tap the send button to open Gmail with the intro filled in, attach all 3 catalogs in order, then hit Send in Gmail. ${list.length} not-yet-emailed practices queued, no duplicates.`,
    );
  };

  const submitLog = () => {
    if (!upNext) return;
    if (!outcome) {
      setLogError("Pick what happened on the call first.");
      return;
    }
    const due = presetDue(reminderPreset, reminderCustom);
    if ((outcome === "callback" || outcome === "interested") && reminderPreset === "custom" && !due) {
      setLogError("Pick a callback date and time, or choose a preset.");
      return;
    }
    logMut.mutate({
      companyId: upNext.id, outcome, note: note.trim(),
      reminderDueAt: due ? due.toISOString() : null,
      reminderContact: reminderContact.trim(),
    });
  };

  const submitAdd = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const name = String(fd.get("name") ?? "").trim();
    const phone = String(fd.get("phone") ?? "").trim();
    if (!name) {
      setAddMessage("Give the practice a name first.");
      return;
    }
    if (phone.replace(/\D/g, "").length < 7) {
      setAddMessage("That phone number looks too short.");
      return;
    }
    addMut.mutate(
      {
        name,
        phone,
        address: String(fd.get("address") ?? "").trim(),
        city: String(fd.get("city") ?? "").trim(),
        state: String(fd.get("state") ?? "").trim(),
        zip: String(fd.get("zip") ?? "").trim(),
        dentist: String(fd.get("dentist") ?? "").trim(),
        specialty: String(fd.get("specialty") ?? "").trim(),
        email: String(fd.get("email") ?? "").trim(),
      },
      {
        onSuccess: (data) => {
          if (data.status === "added") form.reset();
        },
      },
    );
  };

  const handleCsvFile = async (file: File) => {
    setCsvMessage("");
    try {
      const text = await file.text();
      const rows = parseProspectCsv(text);
      if (rows.length === 0) {
        setCsvMessage(
          "No usable rows in that file — it needs at least a practice name and a phone number per row.",
        );
        return;
      }
      importCsvMut.mutate(rows);
    } catch (err) {
      setCsvMessage(
        `Couldn't read that file: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
              <PhoneCall className="h-5 w-5" aria-hidden />
            </span>
            <h1 className="text-lg font-extrabold tracking-tight">
              Cold Call Dialer
            </h1>
          </div>
          <a
            href="#hubspot-panel"
            className={`ml-1 inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold sm:text-xs ${
              hubspot?.connected
                ? "bg-[var(--go)] text-white"
                : "bg-amber-500 text-white"
            }`}
            aria-label={
              hubspot?.connected
                ? "HubSpot is connected — go to the HubSpot sync panel"
                : "HubSpot is not connected — go to the HubSpot sync panel at the top of the page"
            }
          >
            <span className="h-2 w-2 rounded-full bg-white" aria-hidden />
            HubSpot: {hubspot?.connected ? "Connected" : "Not connected"}
          </a>
          {stats && (
            <dl className="ml-auto flex gap-4 font-mono text-right">
              <div>
                <dt className="text-[11px] font-sans font-medium text-[var(--dim)]">
                  To call
                </dt>
                <dd className="text-base font-bold leading-tight">
                  {stats.remaining}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-sans font-medium text-[var(--dim)]">
                  Today
                </dt>
                <dd className="text-base font-bold leading-tight">
                  {stats.calledToday}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-sans font-medium text-[var(--dim)]">
                  <a href="#reminders-panel" className="underline-offset-2 hover:underline">Callbacks</a>
                </dt>
                <dd className="text-base font-bold leading-tight">
                  <a href="#reminders-panel">{stats.callbacks}</a>
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-sans font-medium text-[var(--dim)]">
                  Interested
                </dt>
                <dd className="text-base font-bold leading-tight text-[var(--go)]">
                  {stats.interested}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-sans font-medium text-[var(--dim)]">
                  Emailed
                </dt>
                <dd className="text-base font-bold leading-tight">
                  {stats.emailedToday}
                </dd>
              </div>
            </dl>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-4 pb-10">
        {dialer.isPending && (
          <p className="py-16 text-center text-[var(--dim)]">
            Loading your call list…
          </p>
        )}
        {dialer.error && (
          <div className="py-16 text-center">
            <p className="text-[var(--dim)]">
              Couldn't load your list. Check your connection and try again.
            </p>
            <button
              type="button"
              onClick={() => void dialer.refetch()}
              className="mt-4 rounded-full bg-[var(--accent)] px-5 py-2 font-semibold text-[var(--on-accent)]"
            >
              Retry
            </button>
          </div>
        )}

        {dialer.data && companies.length === 0 && (
          <div className="py-16 text-center">
            <Building2
              className="mx-auto h-10 w-10 text-[var(--dim)]"
              aria-hidden
            />
            <p className="mt-3 font-semibold">Your company list is empty.</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-[var(--dim)]">
              Load the 575 Dental Supply USA companies from your HubSpot list
              to start calling.
            </p>
            <button
              type="button"
              disabled={importMut.isPending}
              onClick={() => importMut.mutate()}
              className="mt-5 rounded-full bg-[var(--accent)] px-6 py-3 font-bold text-[var(--on-accent)] disabled:opacity-50"
            >
              {importMut.isPending ? "Loading…" : "Load my companies"}
            </button>
          </div>
        )}

        {dialer.data && companies.length > 0 && (
          <>
            {dueReminders.length > 0 && (
              <div role="alert" className="mt-4 rounded-[var(--radius)] border-2 border-red-600 bg-red-600 p-4 text-white shadow-sm">
                <p className="flex items-center gap-2 text-lg font-extrabold"><Bell className="h-6 w-6" aria-hidden /> Callback due now!</p>
                {dueReminders.map((r) => (
                  <p key={r.id} className="mt-1 font-semibold">
                    {r.companyName} — {r.phone}{r.contact ? ` — ask for ${r.contact}` : ""}{r.note ? ` — ${r.note}` : ""} (due {fmtDue(r.dueAt)})
                  </p>
                ))}
                <a href="#reminders-panel" className="mt-2 inline-block rounded-full bg-white px-4 py-2 font-extrabold text-red-700">Open reminders</a>
              </div>
            )}
            {/* HubSpot Sync first | Send all email — side by side */}
            <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
            {/* ---------- HubSpot sync (first, left) ---------- */}
            <section
              id="hubspot-panel"
              aria-label="HubSpot connection and sync"
              className="min-w-0 scroll-mt-24 rounded-[var(--radius)] border-2 border-[var(--accent)] bg-[var(--surface)] p-4 shadow-sm sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl font-extrabold tracking-tight">
                  HubSpot Sync
                </h2>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold text-white ${
                    hubspot?.connected ? "bg-[var(--go)]" : "bg-amber-500"
                  }`}
                >
                  {hubspot?.connected ? "● Connected" : "● Not connected yet"}
                </span>
              </div>

              {hubspot?.connected ? (
                <>
                  <p className="mt-2 text-sm leading-relaxed">
                    Connected to your HubSpot.
                    {hubspot.lastSyncedAt
                      ? ` Last synced ${new Date(hubspot.lastSyncedAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}.`
                      : " Not synced yet — tap Sync now."}{" "}
                    Syncing pulls in any new companies you added in HubSpot
                    and updates the totals and company info in this dialer.
                    From now on, calls you log and prospects you add here
                    also push back to HubSpot right away.
                  </p>
                  <p className="mt-1 text-sm font-semibold" aria-live="polite">
                    {companies.length} companies on this list right now.
                  </p>
                  <button
                    type="button"
                    disabled={syncMut.isPending}
                    onClick={() => syncMut.mutate()}
                    className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-6 w-6 ${syncMut.isPending ? "animate-spin" : ""}`}
                      aria-hidden
                    />
                    {syncMut.isPending
                      ? `Syncing with HubSpot… ${syncElapsed}s`
                      : "Sync HubSpot now"}
                  </button>
                  <button
                    type="button"
                    disabled={testSyncMut.isPending}
                    onClick={() => testSyncMut.mutate()}
                    className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-[var(--radius)] border-2 border-[var(--accent)] bg-[var(--surface)] px-4 py-3 text-base font-extrabold disabled:opacity-50"
                  >
                    {testSyncMut.isPending
                      ? `Testing HubSpot sync… ${syncElapsed}s`
                      : "Test HubSpot sync"}
                  </button>
                  {testMessage && (
                    <p
                      className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm font-semibold leading-relaxed"
                      aria-live="polite"
                    >
                      {testMessage}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={disconnectMut.isPending}
                    onClick={() => disconnectMut.mutate()}
                    className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-[var(--dim)] underline decoration-dotted underline-offset-2 disabled:opacity-50"
                  >
                    <Unplug className="h-4 w-4" aria-hidden /> Disconnect
                    HubSpot
                  </button>
                </>
              ) : (
                <>
                  <p className="mt-2 text-sm leading-relaxed">
                    <strong>This is the panel you were looking for.</strong>{" "}
                    Right now this dialer is showing the same{" "}
                    {companies.length} companies already in your HubSpot, but
                    it can't pull in new ones — or push your calls back —
                    until you paste your HubSpot key in the box below,{" "}
                    <strong>right here in this app</strong>. It's saved on the
                    server only and never shown again.
                  </p>
                  <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm leading-relaxed">
                    <li>
                      In HubSpot, go to{" "}
                      <strong>
                        Settings → Integrations → Private Apps
                      </strong>{" "}
                      and create a private app (name it anything, e.g.
                      "Dialer").
                    </li>
                    <li>
                      Under <strong>Scopes</strong>, turn on{" "}
                      <strong>Companies — Read and Write</strong>, then create
                      the app.
                    </li>
                    <li>
                      Copy the token it shows you, paste it in the box below,
                      and tap <strong>Save key &amp; sync</strong> — the sync
                      runs right away, no second step.
                    </li>
                  </ol>
                  <label
                    htmlFor="hubspot-token"
                    className="mt-4 block text-sm font-bold"
                  >
                    Paste your HubSpot private-app token here
                  </label>
                  <input
                    id="hubspot-token"
                    type="password"
                    autoComplete="off"
                    {...FIELDS.saveHubSpotToken.token}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="pat-na1-…"
                    className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-3 font-mono text-base"
                  />
                  {tokenError && (
                    <p
                      role="alert"
                      className="mt-2 text-sm font-medium text-[var(--accent)]"
                    >
                      {tokenError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={tokenMut.isPending || syncMut.isPending}
                    onClick={() => {
                      if (token.trim().length < 10) {
                        setTokenError(
                          "That token looks too short — paste the full private-app token from HubSpot.",
                        );
                        return;
                      }
                      tokenMut.mutate();
                    }}
                    className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-6 w-6 ${tokenMut.isPending || syncMut.isPending ? "animate-spin" : ""}`}
                      aria-hidden
                    />
                    {tokenMut.isPending || syncMut.isPending
                      ? `Saving & syncing… ${syncElapsed}s`
                      : "Save key & sync"}
                  </button>
                  <p className="mt-2 text-xs text-[var(--dim)]">
                    No key yet? No problem — the list below works as-is.
                    Muse can also run a one-off sync for you from chat; just
                    say "run the sync."
                  </p>
                </>
              )}
              {syncProgressBox}
              {syncMessage && !syncBusy && (
                <p
                  className="mt-3 rounded-[var(--radius)] bg-[var(--bg)] px-3 py-2 text-sm font-semibold"
                  aria-live="polite"
                >
                  {syncMessage}
                </p>
              )}
            </section>

            {/* ---------- Send all email ---------- */}
            <section
              id="send-all-panel"
              aria-label="Send email to all practices"
              className="min-w-0 scroll-mt-24 rounded-[var(--radius)] border-2 border-[var(--text)] bg-[var(--surface)] p-4 shadow-sm sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
                    <Send className="h-6 w-6" aria-hidden /> Send all email — bulk run
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
                    One tap starts the run: it queues <strong className="text-[var(--text)]">every not-yet-emailed unique email — {notEmailedList.length}, no duplicates</strong> — and immediately opens Gmail for the first batch (or the first practice, in personalized mode).
                    It works through the whole list in order and keeps count as it goes, so you don&apos;t hunt practice by practice.
                    Gmail still has you hit Send in Gmail (it won&apos;t send in the background), so after that first send the run advances batch by batch / one by one from here.
                  </p>
                  {bouncedExcludedList.length > 0 && (
                    <p className="mt-2 text-xs text-[var(--dim)]">
                      {bouncedExcludedList.length} returned/bounced address{bouncedExcludedList.length === 1 ? "" : "es"} excluded from Send All: {bouncedExcludedList.join(", ")}. Those practices are still on your call list — just no email to a dead address.
                    </p>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-[var(--text)] px-3 py-1 text-xs font-bold text-[var(--bg)]">
                    {notEmailedList.length} queued · not emailed yet · no duplicates
                  </span>
                  {bulkStarted && (
                    <span className="rounded-full bg-[var(--go)] px-3 py-1 text-xs font-bold text-white" aria-live="polite">
                      Sent {bulkSentCount} · Remaining {Math.max(0, bulkList.length - bulkSentCount)}
                    </span>
                  )}
                </div>
              </div>

              {!showBulk ? (
                <button
                  type="button"
                  onClick={startBulkRunAll}
                  aria-label={`Start bulk email run for ${notEmailedList.length} not-yet-emailed unique addresses, no duplicates`}
                  className="mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] active:opacity-90"
                >
                  <Mail className="h-6 w-6" aria-hidden /> Send All — {notEmailedList.length} not emailed yet
                </button>
              ) : (
                <div className="mt-4">
                  {/* Live bulk-run counters — always visible once the run is open */}
                  <div className="rounded-[var(--radius)] bg-[var(--bg)] px-3 py-3" aria-live="polite">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-extrabold">
                        Bulk run: {bulkList.length} queued
                      </p>
                      <p className="font-mono text-sm font-bold">
                        Sent {bulkSentCount} · Remaining {Math.max(0, bulkList.length - bulkSentCount)} · Total {bulkList.length}
                      </p>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--border)]">
                      <div className="h-full bg-[var(--go)] transition-all" style={{ width: `${bulkList.length ? (bulkSentCount / bulkList.length) * 100 : 0}%` }} />
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--dim)]">
                      {bulkSentCount === 0
                        ? `Ready — all ${bulkList.length} are queued in order. Work the button below and it advances through the list in sequence.`
                        : bulkSentCount >= bulkList.length
                          ? "Run complete — every queued practice has been opened in Gmail."
                          : `In progress — ${Math.max(0, bulkList.length - bulkSentCount)} left in this run. Keep tapping the next button below; it moves to the next in line automatically.`}
                    </p>
                  </div>

                  {/* Scope — default is ALL 164, per Brian's bulk confirmation */}
                  <p className="mt-4 text-sm font-bold">Queue for this run</p>
                  <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Choose who to email in this bulk run">
                    {([
                      ["all", `All with email — ${withEmailList.length} unique (includes already emailed)`],
                      ["not_emailed", `Only not emailed yet — ${notEmailedList.length} unique, no duplicates (default)`],
                      ["filtered", `Filtered list only (${filteredWithEmailList.length})`],
                    ] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={bulkScope === value}
                        onClick={() => { setBulkScope(value); setBulkBccBatch(0); setBulkPersonalIdx(0); setBulkSentCount(0); setBulkStarted(true); setBulkNote(""); }}
                        className={`rounded-full px-3 py-2 text-sm font-semibold ${bulkScope === value ? "bg-[var(--text)] text-[var(--bg)]" : "border border-[var(--border)] bg-[var(--surface)]"}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-[var(--dim)]">Default is not-emailed only, deduped by email — nobody gets it twice.</p>

                  {/* Mode */}
                  <p className="mt-4 text-sm font-bold">How do you want to send?</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      aria-pressed={bulkMode === "bcc"}
                      onClick={() => { setBulkMode("bcc"); setBulkStarted(true); setBulkBccBatch(0); setBulkPersonalIdx(0); setBulkSentCount(0); setBulkNote(""); }}
                      className={`rounded-[var(--radius)] border p-3 text-left ${bulkMode === "bcc" ? "border-[var(--accent)] bg-[var(--bg)]" : "border-[var(--border)]"}`}
                    >
                      <span className="block font-extrabold">Fast — BCC batches ⚡ (recommended for all {bulkList.length})</span>
                      <span className="mt-1 block text-sm text-[var(--dim)]">
                        One continuous run through all {bulkList.length} in {bulkBatches.length <= 1 ? "1 Gmail send" : `${bulkBatches.length} Gmail sends`}. Each tap sends the next batch in sequence and the counters advance — no hunting. Everyone is in BCC so they don&apos;t see each other.
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={bulkMode === "personal"}
                      onClick={() => { setBulkMode("personal"); setBulkStarted(true); setBulkBccBatch(0); setBulkPersonalIdx(0); setBulkSentCount(0); setBulkNote(""); }}
                      className={`rounded-[var(--radius)] border p-3 text-left ${bulkMode === "personal" ? "border-[var(--accent)] bg-[var(--bg)]" : "border-[var(--border)]"}`}
                    >
                      <span className="block font-extrabold">Personalized — continuous one-by-one run</span>
                      <span className="mt-1 block text-sm text-[var(--dim)]">
                        Same full queue of {bulkList.length}, walked in order one practice at a time. Each tap opens Gmail for the next in line and advances — you never pick the next practice yourself.
                      </span>
                    </button>
                  </div>

                  {/* Full queue in sequence — the whole bulk run, in order */}
                  {bulkList.length > 0 && (
                    <details className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]" open={bulkStarted && bulkSentCount === 0}>
                      <summary className="cursor-pointer px-3 py-2.5 text-sm font-bold" aria-label={`Bulk run queue, all ${bulkList.length} practices in order`}>
                        Queue in order — all {bulkList.length} in this run (tap to {bulkStarted ? "hide" : "show"})
                      </summary>
                      <ol className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto px-3" aria-label="Bulk email queue in sequence">
                        {bulkList.map((c, idx) => {
                          const isSent = bulkMode === "bcc" ? idx < bulkSentCount : idx < bulkPersonalIdx;
                          const isCurrent = bulkMode === "bcc"
                            ? idx >= bulkSentCount && idx < bulkSentCount + currentBccBatch.length && bulkBccBatch < bulkBatches.length
                            : idx === bulkPersonalIdx;
                          return (
                            <li key={c.id} className={`flex items-center gap-2 py-2 text-sm ${isCurrent ? "font-extrabold" : ""}`}>
                              <span className="w-8 shrink-0 font-mono text-xs text-[var(--dim)]">{idx + 1}.</span>
                              <span className="min-w-0 flex-1 truncate">
                                {c.name} <span className="text-[var(--dim)]">· {c.email}</span>
                              </span>
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${isSent ? "bg-[var(--go)] text-white" : isCurrent ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--border)]"}`}>
                                {isSent ? "Sent ✓" : isCurrent ? (bulkMode === "bcc" ? "Next batch" : "Next") : "Queued"}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    </details>
                  )}

                  {bulkList.length === 0 ? (
                    <p className="mt-4 rounded-[var(--radius)] bg-[var(--bg)] px-3 py-3 text-sm font-semibold">
                      Nobody in this group has an email left to send to — try “All with email” above.
                    </p>
                  ) : (
                    <>
                      <CatalogAttachStep />
                      <label htmlFor="bulk-subject" className="mt-4 block text-sm font-bold">Subject</label>
                      <input
                        id="bulk-subject"
                        {...FIELDS.logBulkEmail.subject}
                        value={bulkSubject}
                        onChange={(e) => setBulkSubject(e.target.value)}
                        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5"
                      />
                      <label htmlFor="bulk-body" className="mt-3 block text-sm font-bold">
                        Message — the intro
                        {bulkMode === "personal" && <span className="font-normal text-[var(--dim)]"> (greeting auto-personalizes per practice)</span>}
                      </label>
                      <textarea
                        id="bulk-body"
                        value={bulkBody}
                        onChange={(e) => setBulkBody(e.target.value)}
                        rows={9}
                        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5 text-[15px] leading-relaxed"
                      />

                      {bulkMode === "bcc" ? (
                        <div className="mt-4">
                          <p className="text-sm text-[var(--dim)]" aria-live="polite">
                            <strong className="text-[var(--text)]">Next in sequence:</strong> Batch <strong className="text-[var(--text)]">{Math.min(bulkBccBatch + 1, bulkBatches.length)} of {bulkBatches.length}</strong>
                            {" "}· Sent {bulkSentCount} · Remaining {Math.max(0, bulkList.length - bulkSentCount)}
                            {currentBccBatch.length > 0 && <> — {currentBccBatch.length} practices in BCC: {currentBccBatch.slice(0, 3).map((c) => c.name).join(", ")}{currentBccBatch.length > 3 ? ` + ${currentBccBatch.length - 3} more` : ""}</>}
                          </p>
                          {bulkBccBatch < bulkBatches.length ? (
                            <button
                              type="button"
                              disabled={logBulkMut.isPending}
                              onClick={() => {
                                const batch = currentBccBatch;
                                if (batch.length === 0) return;
                                const where = openExternal(gmailBccUrl(batch.map((c) => c.email.trim()), bulkSubject.trim(), bulkBody));
                                logBulkMut.mutate({ companyIds: batch.map((c) => c.id), subject: bulkSubject.trim(), body: bulkBody });
                                setBulkStarted(true);
                                setBulkSentCount((n) => n + batch.length);
                                setBulkNote(
                                  where === "tab"
                                    ? `Gmail opened in a new tab with ${batch.length} practices in BCC — attach the 3 catalogs in order and hit Send in Gmail, then come back for the next batch.`
                                    : `Gmail is opening here with ${batch.length} practices in BCC — attach the 3 catalogs in order, hit Send in Gmail, then use Back to return for the next batch.`,
                                );
                                setBulkBccBatch((b) => b + 1);
                              }}
                              aria-label={`Continue bulk run, open Gmail to email batch ${bulkBccBatch + 1} of ${bulkBatches.length}, ${currentBccBatch.length} practices in BCC, ${bulkSentCount} sent so far, ${Math.max(0, bulkList.length - bulkSentCount)} remaining`}
                              className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)] disabled:opacity-50"
                            >
                              <Send className="h-6 w-6" aria-hidden />
                              {bulkBccBatch === 0 ? `▶ Start sending — batch 1 of ${bulkBatches.length} (${currentBccBatch.length} of ${bulkList.length})` : bulkBccBatch + 1 >= bulkBatches.length ? `▶ Send last batch (${currentBccBatch.length}) — finish run` : `▶ Continue run — batch ${bulkBccBatch + 1} of ${bulkBatches.length} (${currentBccBatch.length} more, ${Math.max(0, bulkList.length - bulkSentCount - currentBccBatch.length)} after)`}
                            </button>
                          ) : (
                            <p className="mt-3 rounded-[var(--radius)] bg-[var(--bg)] px-3 py-3 text-center font-bold text-[var(--go)]">
                              ✓ All {bulkList.length} practices opened in Gmail — hit Send in each Gmail tab if you haven&apos;t yet.
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap justify-center gap-2">
                            <button
                              type="button"
                              onClick={async () => {
                                try { await navigator.clipboard.writeText(bulkList.map((c) => c.email.trim()).join(", ")); setBulkNote(`Copied all ${bulkList.length} email addresses — paste into Gmail BCC by hand if you prefer.`); } catch { setBulkNote("Couldn't copy automatically — use the BCC batches above instead."); }
                              }}
                              aria-label="Copy all email addresses for the selected group"
                              className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                            >
                              <Copy className="h-4 w-4" aria-hidden /> Copy all addresses
                            </button>
                            <button
                              type="button"
                              onClick={() => { setBulkBccBatch(0); setBulkSentCount(0); setBulkStarted(true); setBulkNote("Bulk run restarted — all queued from the top."); }}
                              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                            >
                              Restart bulk run
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-4">
                          {currentPersonal ? (
                            <>
                              <p className="text-sm" aria-live="polite">
                                <strong>Next in sequence:</strong> <strong>{currentPersonal.name}</strong> — <span className="break-all font-mono text-sm">{currentPersonal.email}</span>
                                <span className="text-[var(--dim)]"> · {bulkPersonalIdx + 1} of {bulkList.length} · Sent {bulkSentCount} · Remaining {Math.max(0, bulkList.length - bulkPersonalIdx)}</span>
                              </p>
                              <button
                                type="button"
                                onClick={() => {
                                  const c = currentPersonal;
                                  const { subject, body } = personalizedFromBulk(bulkSubject, bulkBody, c);
                                  const where = openExternal(gmailComposeUrl(c.email.trim(), subject, body));
                                  handleLogEmail(c.id, subject, body);
                                  setBulkStarted(true);
                                  setBulkSentCount((n) => n + 1);
                                  setBulkNote(where === "tab" ? `Gmail opened for ${c.name} — attach the 3 catalogs in order & Send in Gmail, then tap Next here.` : `Gmail opening for ${c.name} — attach the 3 catalogs in order, Send in Gmail, then Back to continue.`);
                                  setBulkPersonalIdx((i) => i + 1);
                                }}
                                aria-label={`Continue bulk run, open Gmail to email ${currentPersonal.name}, number ${bulkPersonalIdx + 1} of ${bulkList.length}, and advance to next in sequence`}
                                className="mt-3 flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--accent)] px-4 py-4 text-lg font-extrabold text-[var(--on-accent)]"
                              >
                                <Send className="h-6 w-6" aria-hidden /> ▶ Send to {currentPersonal.name} &amp; advance to next ({bulkPersonalIdx + 1}/{bulkList.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => { setBulkPersonalIdx((i) => i + 1); setBulkNote(`Skipped ${currentPersonal.name}.`); }}
                                className="mt-2 w-full text-center text-sm font-semibold text-[var(--dim)] underline decoration-dotted underline-offset-2"
                              >
                                Skip this one
                              </button>
                            </>
                          ) : (
                            <p className="mt-3 rounded-[var(--radius)] bg-[var(--bg)] px-3 py-3 text-center font-bold text-[var(--go)]">
                              ✓ Done — you walked through all {bulkList.length} practices.
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => { setBulkPersonalIdx(0); setBulkSentCount(0); setBulkStarted(true); setBulkNote("Bulk run restarted — all queued from the top."); }}
                            className="mt-2 mx-auto block rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                          >
                            Restart bulk run
                          </button>
                        </div>
                      )}
                    </>
                  )}

                  {bulkNote && <p className="mt-3 text-center text-sm font-medium" aria-live="polite">{bulkNote}</p>}
                  <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                    Heads up: this logs each practice as “emailed” when Gmail <em>opens</em> — the app can&apos;t see whether you hit Send in Gmail, so only open a batch when you&apos;re ready to send it. Sending the same pitch to many practices at once can land in spam for some offices; the personalized mode avoids that.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowBulk(false)}
                    className="mt-2 text-sm font-semibold text-[var(--dim)] underline decoration-dotted underline-offset-2"
                  >
                    Hide send-all
                  </button>
                </div>
              )}
            </section>
            </div>

            {/* Callback reminders | Up next — side by side, same row */}
            <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
            {/* ---------- Callback reminders ---------- */}
            <section id="reminders-panel" aria-label="Callback reminders" className="min-w-0 scroll-mt-24 rounded-[var(--radius)] border-2 border-amber-500 bg-[var(--surface)] p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-xl font-extrabold tracking-tight"><Bell className="h-6 w-6" aria-hidden /> Callback reminders</h2>
                <span className={`rounded-full px-3 py-1 text-xs font-bold text-white ${dueReminders.length ? "bg-red-600" : "bg-amber-500"}`}>
                  {reminders.length === 0 ? "None set" : dueReminders.length ? `${dueReminders.length} DUE NOW` : `${reminders.length} upcoming`}
                </span>
              </div>
              {notifPerm === "default" && (
                <button type="button" className="mt-2 rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                  onClick={() => { void Notification.requestPermission().then((perm) => setNotifPerm(perm)); }}>
                  Enable browser alerts for due callbacks
                </button>
              )}
              {notifPerm === "denied" && <p className="mt-1 text-xs text-[var(--dim)]">Browser alerts are blocked — the red banner above still shows while the dialer is open.</p>}
              {reminders.length === 0 ? (
                <p className="mt-3 text-sm font-semibold">No callback reminders yet. Your next callback will show up here.</p>
              ) : (
                <div className="mt-3 space-y-4">
                  {([
                    ...(overdueReminders.length ? [{ label: "Overdue — not done yet", items: overdueReminders }] : []),
                    { label: `Today — ${new Date(nowTick).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" })}`, items: todayReminders },
                    ...futureGroups.map(([, items]) => ({ label: `${dayLabel(items[0]!.dueAt)} — ${new Date(items[0]!.dueAt).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" })}`, items })),
                  ] as { label: string; items: Reminder[] }[]).map((group) => (
                    <div key={group.label}>
                      <h3 className="text-sm font-extrabold uppercase tracking-wide">{group.label} ({group.items.length})</h3>
                      {group.items.length === 0 ? (
                        <p className="mt-1 text-sm text-[var(--dim)]">No callbacks for today. Tomorrow's list is separate below.</p>
                      ) : (
                      <ul className="mt-1 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)]">
                  {group.items.map((r) => {
                    const overdue = new Date(r.dueAt).getTime() <= nowTick;
                    return (
                      <li key={r.id} className={`px-3 py-3 ${overdue ? "bg-red-50 dark:bg-red-950" : ""}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-extrabold">{r.companyName}</p>
                            <p className={`text-sm font-bold ${overdue ? "text-red-600" : ""}`}>{overdue ? "🔴 DUE — " : ""}{fmtDue(r.dueAt)}</p>
                            <p className="text-sm text-[var(--dim)]">{r.phone}{r.city ? ` · ${r.city}` : ""}{r.contact ? ` · ask for ${r.contact}` : ""}</p>
                            {r.note && <p className="text-sm">{r.note}</p>}
                          </div>
                          <CallLink phone={r.phone} name={r.companyName} variant="icon" />
                        </div>
                        {editingReminder === r.id ? (
                          <div className="mt-2 flex flex-wrap items-center gap-2">
                            <input type="datetime-local" aria-label="New callback time" value={editDue} onChange={(e) => setEditDue(e.target.value)}
                              className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-2 py-2" />
                            <button type="button" className="rounded-full bg-[var(--text)] px-3 py-1.5 text-sm font-bold text-[var(--bg)]"
                              onClick={() => { if (editDue) reminderMut.mutate(() => api.updateReminder({ id: r.id, dueAt: new Date(editDue).toISOString() })); setEditingReminder(null); }}>Save time</button>
                            <button type="button" className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold" onClick={() => setEditingReminder(null)}>Cancel</button>
                          </div>
                        ) : (
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" className="rounded-full bg-[var(--go)] px-3 py-1.5 text-sm font-bold text-white"
                              onClick={() => reminderMut.mutate(() => api.completeReminder({ id: r.id }))}>✓ Done</button>
                            <button type="button" className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                              onClick={() => reminderMut.mutate(() => api.updateReminder({ id: r.id, dueAt: new Date(Date.now() + 3600000).toISOString() }))}>Snooze 1 hour</button>
                            <button type="button" className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                              onClick={() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9,0,0,0); reminderMut.mutate(() => api.updateReminder({ id: r.id, dueAt: d.toISOString() })); }}>Snooze to tomorrow 9 AM</button>
                            <button type="button" className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold"
                              onClick={() => { setEditingReminder(r.id); setEditDue(toLocalInput(new Date(r.dueAt))); }}>Edit time</button>
                            <button type="button" className="rounded-full border border-[var(--border)] px-3 py-1.5 text-sm font-semibold text-[var(--dim)]"
                              onClick={() => reminderMut.mutate(() => api.deleteReminder({ id: r.id }))}>Delete</button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                      </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-1 text-sm text-[var(--dim)]">
                This list changes each day: <strong>Today</strong> shows only today's callbacks, tomorrow and later days sit under their own day below, and unfinished overdue ones stay in their own section so they aren't lost. Set one when you log a call as <strong>Call back later</strong> or <strong>Interested</strong> — pick a time and who to ask for.
                While this dialer is open you'll get a red banner here (and a browser alert if you allow it) at the due time. If the dialer is closed, no phone push — Muse can also remind you in chat.
              </p>

            </section>

            {/* ---------- Up next / call screen ---------- */}
            <section aria-label="Up next" className="min-w-0 scroll-mt-24">
              {upNext ? (
                <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-sm sm:p-5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-widest text-[var(--accent)]">
                      {focusId != null ? "Calling now" : "Up next"}
                    </p>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusBadgeClass(upNext.status)}`}
                    >
                      {STATUS_LABEL[upNext.status]}
                    </span>
                  </div>
                  <h2 className="mt-2 text-2xl font-extrabold leading-tight tracking-tight">
                    {upNext.name}
                  </h2>
                  <div className="mt-2 space-y-1 text-sm text-[var(--dim)]">
                    {(upNext.city || upNext.address) && (
                      <p className="flex items-start gap-1.5">
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <span>
                          {upNext.address}
                          {upNext.address && upNext.city ? ", " : ""}
                          {upNext.city}
                          {upNext.state ? `, ${upNext.state}` : ""}{" "}
                          {upNext.zip}
                        </span>
                      </p>
                    )}
                    {upNext.dentist && upNext.dentist !== "not found" && (
                      <p className="flex items-start gap-1.5">
                        <NotebookPen
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden
                        />
                        <span>{upNext.dentist}</span>
                      </p>
                    )}
                    {upNext.specialty && (
                      <p className="flex items-start gap-1.5">
                        <Building2
                          className="mt-0.5 h-4 w-4 shrink-0"
                          aria-hidden
                        />
                        <span>{upNext.specialty}</span>
                      </p>
                    )}
                    {upNext.email && (
                      <p className="flex items-start gap-1.5">
                        <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <span className="break-all">{upNext.email}</span>
                        {upNext.emailCount > 0 && (
                          <span className="shrink-0 text-xs">· emailed {upNext.emailCount}×</span>
                        )}
                      </p>
                    )}
                    {upNext.callCount > 0 && (
                      <p className="flex items-start gap-1.5">
                        <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                        <span>
                          Called {upNext.callCount}× before
                          {upNext.lastOutcome
                            ? ` — last: ${OUTCOME_LABEL[upNext.lastOutcome]}`
                            : ""}
                        </span>
                      </p>
                    )}
                  </div>

                  <CallLink
                    phone={upNext.phone}
                    name={upNext.name}
                    variant="hero"
                  />

                  <EmailComposer
                    key={upNext.id}
                    company={upNext}
                    onLogEmail={handleLogEmail}
                  />

                  {/* Pitch */}
                  <div className="mt-4 rounded-[var(--radius)] bg-[var(--bg)] p-3">
                    <div
                      role="tablist"
                      aria-label="Pitch scripts"
                      className="flex gap-2"
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={pitchTab === "live"}
                        onClick={() => setPitchTab("live")}
                        className={`rounded-full px-3 py-1.5 text-sm font-bold ${
                          pitchTab === "live"
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "text-[var(--dim)]"
                        }`}
                      >
                        Live pitch
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={pitchTab === "voicemail"}
                        onClick={() => setPitchTab("voicemail")}
                        className={`rounded-full px-3 py-1.5 text-sm font-bold ${
                          pitchTab === "voicemail"
                            ? "bg-[var(--text)] text-[var(--bg)]"
                            : "text-[var(--dim)]"
                        }`}
                      >
                        <span className="inline-flex items-center gap-1">
                          <Voicemail className="h-4 w-4" aria-hidden />
                          Voicemail
                        </span>
                      </button>
                    </div>
                    <p className="mt-2 text-[15px] leading-relaxed">
                      {pitchTab === "live" ? LIVE_PITCH : VOICEMAIL_PITCH}
                    </p>
                  </div>

                  {/* Log the call */}
                  <fieldset className="mt-4">
                    <legend className="text-sm font-bold">
                      How did it go?
                    </legend>
                    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {OUTCOMES.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          aria-pressed={outcome === o.value}
                          onClick={() => {
                            setOutcome(o.value);
                            setLogError("");
                          }}
                          className={`rounded-[var(--radius)] border px-2 py-2.5 text-sm font-semibold ${
                            outcome === o.value
                              ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)]"
                              : "border-[var(--border)] bg-[var(--surface)]"
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                    <label
                      htmlFor="call-note"
                      className="mt-3 block text-sm font-bold"
                    >
                      Note <span className="font-normal text-[var(--dim)]">(optional)</span>
                    </label>
                    <input
                      id="call-note"
                      {...FIELDS.logCall.note}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Gatekeeper name, best time to call back…"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                    />

                    {(outcome === "callback" || outcome === "interested") && (
                      <div className="mt-3 rounded-[var(--radius)] border-2 border-amber-500 bg-[var(--bg)] p-3">
                        <p className="flex items-center gap-1.5 text-sm font-extrabold"><Bell className="h-4 w-4" aria-hidden /> Remind me to call back…</p>
                        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Callback reminder time">
                          {([
                            ["tomorrow_am", "Tomorrow morning (9 AM)"],
                            ["tomorrow_pm", "Tomorrow afternoon (2 PM)"],
                            ["next_week", "Next week (9 AM)"],
                            ["custom", "Pick date & time"],
                            ["none", "No reminder"],
                          ] as const).map(([value, label]) => (
                            <button key={value} type="button" aria-pressed={reminderPreset === value}
                              onClick={() => setReminderPreset(value)}
                              className={`rounded-full px-3 py-2 text-sm font-bold ${reminderPreset === value ? "bg-amber-500 text-white" : "border border-[var(--border)] bg-[var(--surface)]"}`}>
                              {label}
                            </button>
                          ))}
                        </div>
                        {reminderPreset === "custom" && (
                          <input type="datetime-local" aria-label="Callback date and time" value={reminderCustom}
                            onChange={(e) => setReminderCustom(e.target.value)}
                            className="mt-2 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
                        )}
                        {reminderPreset !== "none" && (
                          <>
                            <label htmlFor="reminder-contact" className="mt-2 block text-sm font-bold">Who do I ask for?</label>
                            <input id="reminder-contact" value={reminderContact} onChange={(e) => setReminderContact(e.target.value)}
                              placeholder="Manager, office manager, Dr. …"
                              className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" />
                            <p className="mt-1 text-xs text-[var(--dim)]">Your note above rides along with the reminder. It'll show in Callback reminders right next to Up next, red when due.</p>
                          </>
                        )}
                      </div>
                    )}
                    {logError && (
                      <p role="alert" className="mt-2 text-sm font-medium text-[var(--accent)]">
                        {logError}
                      </p>
                    )}
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={logMut.isPending}
                        onClick={submitLog}
                        className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--text)] px-4 py-3 font-bold text-[var(--bg)] disabled:opacity-50"
                      >
                        <Check className="h-5 w-5" aria-hidden />
                        {logMut.isPending ? "Saving…" : "Log call & next"}
                      </button>
                      <button
                        type="button"
                        disabled={skipMut.isPending}
                        onClick={() => skipMut.mutate({ companyId: upNext.id })}
                        className="flex min-h-12 items-center justify-center rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 font-bold disabled:opacity-50"
                      >
                        {skipMut.isPending ? "Skipping…" : "Skip — come back later"}
                      </button>
                      {focusId != null && (
                        <button
                          type="button"
                          onClick={() => setFocusId(null)}
                          className="rounded-[var(--radius)] border border-[var(--border)] px-4 py-3 font-semibold"
                        >
                          Back to queue
                        </button>
                      )}
                    </div>
                    {upNext.status !== "new" && (
                      <button
                        type="button"
                        disabled={statusMut.isPending}
                        onClick={() => {
                          statusMut.mutate({
                            companyId: upNext.id,
                            status: "new",
                          });
                          setSessionDone((prev) =>
                            prev.filter((id) => id !== upNext.id),
                          );
                        }}
                        className="mt-2 text-sm font-semibold text-[var(--dim)] underline decoration-dotted underline-offset-2 disabled:opacity-50"
                      >
                        Reset this one to "To call" and put it back in the
                        queue
                      </button>
                    )}
                  </fieldset>
                </div>
              ) : (
                <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
                  <ListChecks
                    className="mx-auto h-10 w-10 text-[var(--go)]"
                    aria-hidden
                  />
                  <p className="mt-2 text-lg font-extrabold">
                    Queue's clear for now.
                  </p>
                  <p className="mt-1 text-sm text-[var(--dim)]">
                    Every company has been worked in this session. Pick any
                    company below to call it again.
                  </p>
                </div>
              )}
            </section>
            </div>

            {/* ---------- List ---------- */}
            <section aria-label="Company list" className="mx-auto mt-8 max-w-3xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-extrabold tracking-tight">
                  Companies
                </h2>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="#send-all-panel"
                    onClick={startBulkRunAll}
                    aria-label={`Start bulk email run for ${notEmailedList.length} not-yet-emailed unique addresses, no duplicates`}
                    className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-3 py-1.5 text-sm font-bold text-[var(--on-accent)]"
                  >
                    <Send className="h-4 w-4" aria-hidden /> Send All — bulk run ({notEmailedList.length} not emailed)
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowAdd((v) => !v)}
                    aria-expanded={showAdd}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold"
                  >
                    <Plus className="h-4 w-4" aria-hidden /> Add prospect
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold">
                    <Upload className="h-4 w-4" aria-hidden />
                    {importCsvMut.isPending ? "Importing…" : "Import CSV"}
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      aria-label="Import prospects from a CSV file"
                      className="sr-only"
                      disabled={importCsvMut.isPending}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleCsvFile(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={exportMut.isPending}
                    onClick={() => exportMut.mutate()}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" aria-hidden />
                    {exportMut.isPending ? "Preparing…" : "Export for HubSpot"}
                  </button>
                </div>
              </div>
              {csvMessage && (
                <p className="mt-2 text-sm font-medium" aria-live="polite">
                  {csvMessage}
                </p>
              )}
              {exportError && (
                <p role="alert" className="mt-2 text-sm font-medium text-[var(--accent)]">
                  Export failed: {exportError}
                </p>
              )}
              <p className="mt-1 text-xs text-[var(--dim)]">
                Import takes the same columns as the HubSpot file (Company
                name, Street Address, City, State/Region, Postal Code, Phone
                Number, Dentist(s), Specialty / Type, Email). Duplicates —
                same name, phone, and address — are skipped automatically.
              </p>

              {showAdd && (
                <form
                  onSubmit={submitAdd}
                  className="mt-3 grid gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-2"
                >
                  <div>
                    <label htmlFor="add-name" className="text-sm font-bold">
                      Practice name
                    </label>
                    <input
                      {...FIELDS.addCompany.name}
                      name="name"
                      id="add-name"
                      required
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="add-phone" className="text-sm font-bold">
                      Phone
                    </label>
                    <input
                      {...FIELDS.addCompany.phone}
                      name="phone"
                      id="add-phone"
                      type="tel"
                      required
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="add-address" className="text-sm font-bold">
                      Street address
                    </label>
                    <input
                      {...FIELDS.addCompany.address}
                      name="address"
                      id="add-address"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="add-city" className="text-sm font-bold">
                      City
                    </label>
                    <input
                      {...FIELDS.addCompany.city}
                      name="city"
                      id="add-city"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="add-state" className="text-sm font-bold">
                        State
                      </label>
                      <input
                        {...FIELDS.addCompany.state}
                        name="state"
                        id="add-state"
                        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="add-zip" className="text-sm font-bold">
                        ZIP
                      </label>
                      <input
                        {...FIELDS.addCompany.zip}
                        name="zip"
                        id="add-zip"
                        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="add-dentist" className="text-sm font-bold">
                      Dentist / doctor
                    </label>
                    <input
                      {...FIELDS.addCompany.dentist}
                      name="dentist"
                      id="add-dentist"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label htmlFor="add-specialty" className="text-sm font-bold">
                      Specialty
                    </label>
                    <input
                      {...FIELDS.addCompany.specialty}
                      name="specialty"
                      id="add-specialty"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="add-email" className="text-sm font-bold">
                      Email
                    </label>
                    <input
                      {...FIELDS.addCompany.email}
                      name="email"
                      id="add-email"
                      type="email"
                      className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border)] px-3 py-2"
                    />
                  </div>
                  {addMessage && (
                    <p className="text-sm font-medium sm:col-span-2" aria-live="polite">
                      {addMessage}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={addMut.isPending}
                    className="rounded-[var(--radius)] bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--on-accent)] disabled:opacity-50 sm:col-span-2"
                  >
                    {addMut.isPending ? "Checking…" : "Save prospect"}
                  </button>
                </form>
              )}

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--dim)]"
                    aria-hidden
                  />
                  <input
                    type="search"
                    aria-label="Search companies"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, dentist, specialty…"
                    className="w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] py-2.5 pl-9 pr-3"
                  />
                </div>
                <label className="sr-only" htmlFor="city-filter">
                  Filter by city
                </label>
                <select
                  id="city-filter"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                >
                  <option value="all">All cities</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div
                className="mt-3 flex flex-wrap gap-2"
                role="group"
                aria-label="Filter by status"
              >
                {(
                  [
                    ["all", "All"],
                    ["new", "To call"],
                    ["callback", "Callbacks"],
                    ["interested", "Interested"],
                    ["called", "Called"],
                    ["not_interested", "Not interested"],
                    ["do_not_call", "Do not call"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={statusFilter === value}
                    onClick={() => setStatusFilter(value)}
                    className={`rounded-full px-3 py-1.5 text-sm font-semibold ${
                      statusFilter === value
                        ? "bg-[var(--text)] text-[var(--bg)]"
                        : "border border-[var(--border)] bg-[var(--surface)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <p className="mt-3 text-sm text-[var(--dim)]" aria-live="polite">
                {filtered.length}{" "}
                {filtered.length === 1 ? "company" : "companies"}
                {filtered.length > visibleList.length
                  ? ` — showing first ${visibleList.length}`
                  : ""}
              </p>

              <ul className="mt-2 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                {visibleList.map((c) => (
                  <li key={c.id}>
                    <div className="flex flex-wrap items-center gap-3 px-3 py-3">
                      <button
                        type="button"
                        onClick={() => {
                          setFocusId(c.id);
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        aria-label={`Work ${c.name} next`}
                        className="min-w-0 flex-1 text-left"
                      >
                        <span className="block truncate font-bold">
                          {c.name}
                        </span>
                        <span className="block truncate text-sm text-[var(--dim)]">
                          {c.city}
                          {c.specialty ? ` · ${c.specialty}` : ""}
                          {c.callCount > 0 ? ` · called ${c.callCount}×` : ""}
                          {c.emailCount > 0 ? ` · emailed ${c.emailCount}×` : ""}
                          {c.email ? ` · has email` : ""}
                        </span>
                      </button>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${statusBadgeClass(c.status)}`}
                      >
                        {STATUS_LABEL[c.status]}
                      </span>
                      <EmailIconButton company={c} onLogEmail={handleLogEmail} />
                      <CallLink phone={c.phone} name={c.name} variant="icon" />
                    </div>
                  </li>
                ))}
                {visibleList.length === 0 && (
                  <li className="px-4 py-8 text-center text-[var(--dim)]">
                    No companies match that filter.
                  </li>
                )}
              </ul>
              {filtered.length > visibleList.length && (
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="mt-3 inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-semibold"
                >
                  <ChevronDown className="h-4 w-4" aria-hidden />
                  Show all {filtered.length}
                </button>
              )}
            </section>

            {/* ---------- Recent calls ---------- */}
            <section aria-label="Recent calls" className="mx-auto mt-8 max-w-3xl">
              <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
                <History className="h-5 w-5" aria-hidden /> Recent calls
              </h2>
              {recent.data && recent.data.calls.length > 0 ? (
                <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                  {recent.data.calls.slice(0, 12).map((call) => (
                    <li key={call.id} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-bold">{call.companyName}</p>
                        <p className="shrink-0 text-xs text-[var(--dim)]">
                          {new Date(call.createdAt).toLocaleString([], {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <p className="text-sm text-[var(--dim)]">
                        {OUTCOME_LABEL[call.outcome]}
                        {call.note ? ` — ${call.note}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  No calls logged yet. Work the queue up top and they'll land
                  here.
                </p>
              )}
            </section>

            {/* ---------- Recent emails ---------- */}
            <section aria-label="Recent emails" className="mx-auto mt-8 max-w-3xl">
              <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight">
                <Mail className="h-5 w-5" aria-hidden /> Recent emails
              </h2>
              {recentEmails.data && recentEmails.data.emails.length > 0 ? (
                <ul className="mt-3 divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                  {recentEmails.data.emails.slice(0, 12).map((em) => (
                    <li key={em.id} className="px-4 py-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-bold">{em.companyName}</p>
                        <p className="shrink-0 text-xs text-[var(--dim)]">
                          {new Date(em.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                        </p>
                      </div>
                      <p className="truncate text-sm text-[var(--dim)]">
                        {em.companyEmail} — {em.subject}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  No emails opened yet. Tap “Email with Gmail” on a practice with an email and it’ll land here once you open it in Gmail.
                </p>
              )}
              {stats && (
                <p className="mt-2 text-xs text-[var(--dim)]">
                  {stats.withEmail} of {stats.total} practices have an email on file.
                </p>
              )}
            </section>

            {/* ---------- Footer notes ---------- */}
            <p className="mt-8 flex items-start gap-1.5 text-xs text-[var(--dim)]">
              <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              Companies you mark "Do not call" stay out of the Up Next queue.
              HubSpot sync lives at the top of this page — tap the HubSpot
              status in the header to jump back to it.
            </p>

            <p className="mt-6 text-xs text-[var(--dim)]">
              {companies.length} companies on the list · Dental Supply USA
              prospect list
            </p>
          </>
        )}
      </main>
    </div>
  );
}
