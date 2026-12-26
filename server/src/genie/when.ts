/** Delivery times said in chat, read by code: "at 8 pm", "tomorrow 9:30 am", "kal raat 8 baje". */
const DAY_MS = 24 * 60 * 60_000;
const IST_MS = 330 * 60_000;

/** Whether the message is about time at all. If not, a time from the model was made up. */
export const mentionsTime = (message: string): boolean =>
  /\b(?:\d{1,2}(?::\d{2})? ?(?:am|pm|baje)|\d{1,2}:\d{2}|tomorrow|tonight|today|later|morning|afternoon|evening|night|noon|midnight|hours?|now|asap|soon|schedule|kal|aaj|abhi|subah|dopahar|shaam|raat|ghante|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i.test(
    message,
  );

/**
 * Indian local time such as "2026-12-26T20:00", "now", or undefined when code is
 * not sure. `chosen` is the time already set: "make it 9 pm" keeps its day.
 */
export function readWhen(message: string, now = new Date(), chosen?: string | null): string | undefined {
  const text = message.toLowerCase();
  if (/\b(?:asap|as soon as possible|right away|immediately|right now|deliver (?:it )?now|abhi (?:bhej|chahiye))\b/.test(text)) {
    return "now";
  }
  const local = (at: number) => new Date(at + IST_MS).toISOString().slice(0, 16);

  const later = text.match(/\bafter (\d{1,2}|an) hours?\b|\b(\d{1,2}|an) hours? later\b|\b(\d{1,2}) ghante baad\b/);
  if (later) {
    const count = later[1] ?? later[2] ?? later[3];
    return local(now.getTime() + (count === "an" ? 1 : Number(count)) * 60 * 60_000);
  }

  const twelve = text.match(/\b(\d{1,2})(?:[:.]([0-5]\d))? ?(am|pm)\b/);
  const twentyFour = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  const baje = text.match(/\b(\d{1,2})(?:[:.]([0-5]\d))? baje\b/);
  let hour: number;
  let minute: number;
  if (twelve && Number(twelve[1]) >= 1 && Number(twelve[1]) <= 12) {
    hour = (Number(twelve[1]) % 12) + (twelve[3] === "pm" ? 12 : 0);
    minute = Number(twelve[2] ?? 0);
  } else if (baje && Number(baje[1]) >= 1 && Number(baje[1]) <= 12) {
    const early = /\b(?:subah|morning)\b/.test(text);
    if (!early && !/\b(?:shaam|raat|dopahar|evening|tonight|night)\b/.test(text)) return undefined;
    hour = (Number(baje[1]) % 12) + (early ? 0 : 12);
    minute = Number(baje[2] ?? 0);
  } else if (twentyFour && !twelve) {
    hour = Number(twentyFour[1]);
    minute = Number(twentyFour[2]);
  } else {
    return undefined;
  }
  // Another day by name is left to the model.
  if (/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\bday after\b|\bparso\b/.test(text)) return undefined;

  const namesDay = /\b(?:tomorrow|kal|today|tonight|aaj)\b/.test(text);
  if (chosen && !namesDay) return `${chosen.slice(0, 10)}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const midnight = Math.floor((now.getTime() + IST_MS) / DAY_MS) * DAY_MS - IST_MS;
  let at = midnight + (hour * 60 + minute) * 60_000;
  if (/\b(?:tomorrow|kal)\b/.test(text)) at += DAY_MS;
  // "At 8 am" said in the evening means the next morning.
  else if (at <= now.getTime() && !namesDay) at += DAY_MS;
  return local(at);
}
