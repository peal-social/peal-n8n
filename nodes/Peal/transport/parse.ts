import type {
  GenericValue,
  IDataObject,
  JsonObject,
  JsonValue,
} from "n8n-workflow";

export const DEFAULT_SERVER = "https://api.peal.social";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const asText = (value: unknown): string | undefined => {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
};

export const asTextOrNumber = (value: unknown): string | undefined => {
  const text = asText(value);

  if (text !== undefined) {
    return text;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }

  return undefined;
};

export const asNumber = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

export const asBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();

    if (normalized === "true") {
      return true;
    }

    if (normalized === "false") {
      return false;
    }
  }

  return undefined;
};

export const asStringArray = (value: unknown): string[] => {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  if (!Array.isArray(value)) {
    return [];
  }

  const out: string[] = [];

  for (const item of value) {
    const text = asText(item);

    if (text !== undefined) {
      out.push(text);
    }
  }

  return out;
};

export const asTokenList = (value: unknown): string[] => {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }

  if (typeof value === "number") {
    return [String(value)];
  }

  if (!Array.isArray(value)) {
    return [];
  }

  const out: string[] = [];

  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();

      if (trimmed.length > 0) {
        out.push(trimmed);
      }
    } else if (typeof item === "number") {
      out.push(String(item));
    } else if (item !== null && item !== undefined) {
      out.push(String(item));
    }
  }

  return out;
};

export const asRecordArray = (value: unknown): Record<string, unknown>[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  const out: Record<string, unknown>[] = [];

  for (const item of value) {
    if (isRecord(item)) {
      out.push(item);
    }
  }

  return out;
};

export const normalizeServer = (value: unknown): string => {
  const raw = asText(value) ?? DEFAULT_SERVER;

  return raw.replace(/\/+$/u, "");
};

export const readResourceLocatorValue = (value: unknown): string => {
  const direct = asText(value);

  if (direct !== undefined) {
    return direct;
  }

  if (isRecord(value)) {
    return asText(value.value) ?? "";
  }

  return "";
};

export const parseJsonObjectInput = (
  value: unknown
): Record<string, unknown> | undefined => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (isRecord(value)) {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      return undefined;
    }

    const parsed: unknown = JSON.parse(trimmed);

    if (isRecord(parsed)) {
      return parsed;
    }

    throw new Error("Expected a JSON object");
  }

  throw new Error("Expected a JSON object");
};

export const unwrapData = (value: unknown): unknown => {
  if (isRecord(value) && "data" in value) {
    return value.data;
  }

  return value;
};

export const readNextCursor = (value: unknown): string | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  if (isRecord(value.pagination)) {
    const nested = asText(value.pagination.nextCursor);

    if (nested !== undefined) {
      return nested;
    }
  }

  const direct = asText(value.nextCursor);

  if (direct !== undefined) {
    return direct;
  }

  if (isRecord(value.data)) {
    return asText(value.data.nextCursor);
  }

  return undefined;
};

const MAX_JSON_DEPTH = 16;

const toJsonValueInternal = (
  value: unknown,
  seen: WeakSet<object>,
  depth: number
): JsonValue => {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (depth >= MAX_JSON_DEPTH) {
    return "[Truncated]";
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }

    seen.add(value);
    const out = value.map((item) => toJsonValueInternal(item, seen, depth + 1));

    seen.delete(value);

    return out;
  }

  if (isRecord(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }

    seen.add(value);
    const out: JsonObject = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValueInternal(entry, seen, depth + 1);
      }
    }

    seen.delete(value);

    return out;
  }

  return null;
};

export const toJsonValue = (value: unknown): JsonValue =>
  toJsonValueInternal(value, new WeakSet<object>(), 0);

export const asJsonObject = (value: unknown): JsonObject => {
  const seen = new WeakSet<object>();

  if (value instanceof Error) {
    seen.add(value);

    const out: JsonObject = {
      message: value.message,
      name: value.name,
    };

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValueInternal(entry, seen, 1);
      }
    }

    return out;
  }

  if (isRecord(value)) {
    seen.add(value);

    const out: JsonObject = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValueInternal(entry, seen, 1);
      }
    }

    return out;
  }

  return { message: String(value) };
};

export const toDataValue = (value: unknown): IDataObject[string] => {
  if (
    value === null ||
    value === undefined ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    const out: GenericValue[] = [];

    for (const item of value) {
      out.push(toDataValue(item));
    }

    return out;
  }

  if (isRecord(value)) {
    const out: IDataObject = {};

    for (const [key, entry] of Object.entries(value)) {
      out[key] = toDataValue(entry);
    }

    return out;
  }

  return null;
};

export const asDataObject = (value: unknown): IDataObject => {
  if (isRecord(value)) {
    const out: IDataObject = {};

    for (const [key, entry] of Object.entries(value)) {
      out[key] = toDataValue(entry);
    }

    return out;
  }

  return { data: toDataValue(value) };
};

export const recordMapToList = (
  value: unknown,
  idKey: string
): IDataObject[] => {
  if (Array.isArray(value)) {
    return asRecordArray(value).map((entry) => asDataObject(entry));
  }

  if (!isRecord(value)) {
    return [];
  }

  const out: IDataObject[] = [];

  for (const [entryId, entryValue] of Object.entries(value)) {
    if (isRecord(entryValue)) {
      const item = asDataObject(entryValue);

      if (item[idKey] === undefined) {
        item[idKey] = entryId;
      }

      out.push(item);
    }
  }

  return out;
};
