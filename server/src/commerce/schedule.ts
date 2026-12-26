/** Orders for later. Times without a zone are Indian time, as customers mean them. */
import { AppError } from "../errors.js";

/** How long a preview can be answered. */
export const CONFIRMATION_TTL_MS = 10 * 60_000;
const MAX_AHEAD_MS = 7 * 24 * 60 * 60_000;
const IST_MS = 330 * 60_000;

/** "2026-12-26T20:00+05:30" */
export const inIndia = (at: Date): string => `${new Date(at.getTime() + IST_MS).toISOString().slice(0, 16)}+05:30`;

/** "Sat, 26 Dec, 8:00 pm" */
export const timeLabel = (at: Date): string =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);

/** Null means as soon as possible. */
export function parseDeliverAt(input: string): Date | null {
  const text = input.trim();
  if (/^(?:now|asap)$/i.test(text)) return null;
  const match = text.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/i);
  const at = match ? new Date(`${match[1]}T${match[2]}:00${match[3]?.toUpperCase() ?? "+05:30"}`) : undefined;
  if (!at || Number.isNaN(at.getTime())) {
    throw new AppError(400, "INVALID_TIME", 'Give deliver_at like 2026-12-26T20:00 (Indian time), or "now"');
  }
  return at;
}

/** The kitchen needs its time, and the customer up to 10 minutes to say yes. */
export function assertDeliverable(at: Date, etaMinutes: number, now: Date): void {
  const earliest = new Date(now.getTime() + etaMinutes * 60_000 + CONFIRMATION_TTL_MS);
  if (at < earliest) {
    throw new AppError(422, "TIME_TOO_SOON", `The earliest time that can be scheduled is ${timeLabel(earliest)}`);
  }
  if (at.getTime() > now.getTime() + MAX_AHEAD_MS) {
    throw new AppError(422, "TIME_TOO_FAR", "Orders can be scheduled up to 7 days ahead");
  }
}
