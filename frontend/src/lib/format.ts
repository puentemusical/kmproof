// Formatting shared by every view. Amounts are bigint lovelace; times are
// POSIX ms. Locale-aware formatting uses the app's language tag.

const LOVELACE = 1_000_000n;

/** 1234567n → "1.234567 tADA"; at least 2 decimals, at most 6. */
export function formatAda(lovelace: bigint, unit = "tADA"): string {
  const negative = lovelace < 0n;
  const abs = negative ? -lovelace : lovelace;
  const whole = abs / LOVELACE;
  let frac = (abs % LOVELACE).toString().padStart(6, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  const wholeText = whole.toLocaleString("en-US");
  return `${negative ? "−" : ""}${wholeText}.${frac} ${unit}`;
}

/** "0.1" → 100000n; null when not a positive amount with at most 6 decimals. */
export function parseAda(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  const value = BigInt(whole!) * LOVELACE + BigInt(frac.padEnd(6, "0"));
  return value > 0n ? value : null;
}

/** A whole number above 0, or null. */
export function parsePositiveInt(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d{1,9}$/.test(t)) return null;
  const value = BigInt(t);
  return value > 0n ? value : null;
}

/** A date and time in the user's time zone, with the zone's short name. */
export function formatTime(ms: number | bigint): string {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(Number(ms)));
}

/** The user's time zone, e.g. "GMT-3". */
export function localZone(): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZoneName: "short" }).formatToParts(new Date());
  return parts.find((p) => p.type === "timeZoneName")?.value ?? "local";
}

/** A `datetime-local` input's value for a time (local zone). */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A `datetime-local` value (local zone) as POSIX ms, or null. */
export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** "abcdef…123456": the start and end of a long hex or bech32 string. */
export function shorten(text: string, head = 8, tail = 6): string {
  return text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`;
}

/** A destination id (hex bytes) as text when it is printable ASCII. */
export function destinationLabel(idHex: string): string {
  if (idHex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(idHex)) return idHex;
  let text = "";
  for (let i = 0; i < idHex.length; i += 2) {
    const code = parseInt(idHex.slice(i, i + 2), 16);
    if (code < 0x20 || code > 0x7e) return `0x${idHex}`;
    text += String.fromCharCode(code);
  }
  return text || `0x${idHex}`;
}

/** A site code as the hex bytes a destination id holds (UTF-8). */
export function destinationId(code: string): string {
  return Array.from(new TextEncoder().encode(code.trim()))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
