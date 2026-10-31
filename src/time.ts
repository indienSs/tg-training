import { config } from "./config";

const cache = new Map<string, Intl.DateTimeFormat>();

function fmt(options: Intl.DateTimeFormatOptions, locale = "ru-RU"): Intl.DateTimeFormat {
  const key = `${locale}:${JSON.stringify(options)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: config.timezone, ...options });
    cache.set(key, f);
  }
  return f;
}

function tzOffsetMs(date: Date): number {
  const parts = fmt(
    {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    },
    "en-US",
  ).formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== "literal" && part.type !== "dayPeriod") {
      map[part.type] = Number(part.value);
    }
  }
  const asUtc = Date.UTC(map.year, map.month - 1, map.day, map.hour % 24, map.minute, map.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  let ts = wall;
  for (let i = 0; i < 3; i++) {
    const next = wall - tzOffsetMs(new Date(ts));
    if (next === ts) {
      break;
    }
    ts = next;
  }
  return new Date(ts);
}

export function fmtDateTime(date: Date): string {
  return fmt({
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function fmtDateShort(date: Date): string {
  return fmt({ weekday: "short", day: "numeric", month: "short" }).format(date);
}

export function fmtTime(date: Date): string {
  return fmt({ hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

export function dateKey(date: Date): string {
  return fmt({ year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA").format(date);
}

export function todayStartUtc(): Date {
  const [y, m, d] = dateKey(new Date()).split("-").map(Number);
  return zonedToUtc(y, m, d, 0, 0);
}

export interface ParsedDate {
  y: number;
  m: number;
  d: number;
  explicitYear: boolean;
}

export function parseDateInput(text: string): ParsedDate | null {
  const match = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const d = Number(match[1]);
  const m = Number(match[2]);
  if (d < 1 || d > 31 || m < 1 || m > 12) {
    return null;
  }
  const explicitYear = Boolean(match[3]);
  const y = explicitYear ? Number(match[3]) : Number(dateKey(new Date()).slice(0, 4));
  if (new Date(Date.UTC(y, m - 1, d)).getUTCMonth() !== m - 1) {
    return null;
  }
  return { y, m, d, explicitYear };
}

export function parseTimeInput(text: string): { hh: number; mm: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 23 || mm > 59) {
    return null;
  }
  return { hh, mm };
}

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
