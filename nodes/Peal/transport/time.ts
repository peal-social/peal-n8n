import { asText, isRecord } from "./parse.js";

const OFFSET_SUFFIX_PATTERN = /(?:[Zz]|[+-]\d{2}(?::?\d{2})?)$/u;

const FLOATING_DATETIME_PATTERN =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:[T ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.(?<ms>\d+))?)?)?$/u;

interface WallClockParts {
  day: number;
  hour: number;
  minute: number;
  month: number;
  ms: number;
  second: number;
  year: number;
}

const isIsoConvertible = (value: unknown): value is { toISO: () => unknown } =>
  isRecord(value) && typeof value.toISO === "function";

const extractDateText = (value: unknown): string | undefined => {
  const direct = asText(value);

  if (direct !== undefined) {
    return direct;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  }

  if (isIsoConvertible(value)) {
    return asText(value.toISO());
  }

  return undefined;
};

const toInt = (text: string): number => Math.trunc(Number(text));

const getTimeZoneOffsetMs = (utcMs: number, timeZone: string): number => {
  const formatter = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    month: "2-digit",
    second: "2-digit",
    timeZone,
    year: "numeric",
  });

  const parts = formatter.formatToParts(new Date(utcMs));
  const map = new Map<string, number>();

  for (const part of parts) {
    if (part.type !== "literal") {
      map.set(part.type, toInt(part.value));
    }
  }

  const asUtcMs = Date.UTC(
    map.get("year") ?? 1970,
    (map.get("month") ?? 1) - 1,
    map.get("day") ?? 1,
    (map.get("hour") ?? 0) % 24,
    map.get("minute") ?? 0,
    map.get("second") ?? 0
  );

  const truncatedUtcMs = Math.floor(utcMs / 1000) * 1000;

  return asUtcMs - truncatedUtcMs;
};

const parseWallClockParts = (raw: string): WallClockParts | undefined => {
  const match = FLOATING_DATETIME_PATTERN.exec(raw);

  if (match?.groups === undefined) {
    return undefined;
  }

  const year = toInt(match.groups.year ?? "");
  const month = toInt(match.groups.month ?? "");
  const day = toInt(match.groups.day ?? "");
  const hour = toInt(match.groups.hour ?? "0");
  const minute = toInt(match.groups.minute ?? "0");
  const second = toInt(match.groups.second ?? "0");
  const ms = toInt((match.groups.ms ?? "0").slice(0, 3).padEnd(3, "0"));

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return undefined;
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return undefined;
  }

  const checkDate = new Date(Date.UTC(year, month - 1, day));

  const sameDay =
    checkDate.getUTCFullYear() === year &&
    checkDate.getUTCMonth() === month - 1 &&
    checkDate.getUTCDate() === day;

  return sameDay ? { day, hour, minute, month, ms, second, year } : undefined;
};

const resolveWallClockInTimeZone = (
  raw: string,
  timeZone: string
): string | undefined => {
  const parts = parseWallClockParts(raw);

  if (parts === undefined) {
    return undefined;
  }

  const wallUtcMs = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.ms
  );

  const tz = asText(timeZone) ?? "UTC";

  try {
    const firstOffset = getTimeZoneOffsetMs(wallUtcMs, tz);
    const secondOffset = getTimeZoneOffsetMs(wallUtcMs - firstOffset, tz);

    return new Date(wallUtcMs - secondOffset).toISOString();
  } catch {
    return undefined;
  }
};

const IANA_TIME_ZONE_PATTERN = /^[A-Z][\w+-]*(?:\/[A-Z][\w+-]*)*$/u;

export const isValidTimeZone = (timeZone: string): boolean => {
  const tz = asText(timeZone);

  if (tz === undefined || !IANA_TIME_ZONE_PATTERN.test(tz)) {
    return false;
  }

  try {
    const resolved = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
    }).resolvedOptions().timeZone;

    if (resolved.length === 0) {
      return false;
    }

    return resolved.toLowerCase() === tz.toLowerCase() ? resolved === tz : true;
  } catch {
    return false;
  }
};

/**
 * Converts a string, JS Date, or Luxon DateTime expression into a UTC ISO-8601 string.
 * Floating wall-clock timestamps from n8n's dateTime picker are interpreted in `timeZone`
 * rather than the host container's OS timezone.
 */
export const resolveIsoTimestamp = (
  value: unknown,
  timeZone: string
): string | undefined => {
  const raw = extractDateText(value);

  if (raw === undefined) {
    return undefined;
  }

  if (FLOATING_DATETIME_PATTERN.test(raw)) {
    return resolveWallClockInTimeZone(raw, timeZone);
  }

  if (OFFSET_SUFFIX_PATTERN.test(raw)) {
    const parsed = new Date(raw);

    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }

  const fallback = new Date(raw);

  return Number.isNaN(fallback.getTime()) ? undefined : fallback.toISOString();
};
