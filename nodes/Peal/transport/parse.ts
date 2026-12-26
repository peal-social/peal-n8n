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

export const normalizeServer = (value: unknown): string => {
  const raw = asText(value) ?? DEFAULT_SERVER;

  return raw.replace(/\/+$/u, "");
};

export const toJsonValue = (value: unknown): JsonValue => {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }

  if (isRecord(value)) {
    const out: JsonObject = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValue(entry);
      }
    }

    return out;
  }

  return null;
};

export const asJsonObject = (value: unknown): JsonObject => {
  if (value instanceof Error) {
    const out: JsonObject = {
      message: value.message,
      name: value.name,
    };

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValue(entry);
      }
    }

    return out;
  }

  if (isRecord(value)) {
    const out: JsonObject = {};

    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) {
        out[key] = toJsonValue(entry);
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
