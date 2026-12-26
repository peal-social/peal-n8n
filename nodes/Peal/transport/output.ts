import type { IDataObject } from "n8n-workflow";

export type OutputMode = "raw" | "selectedFields" | "simplified";

export const readOutputMode = (value: unknown): OutputMode => {
  if (value === "simplified" || value === "selectedFields") {
    return value;
  }

  return "raw";
};

export const formatOutputRecord = (
  record: IDataObject,
  mode: OutputMode,
  simplifiedFields: readonly string[],
  selectedFields: readonly string[],
  idField: string
): IDataObject => {
  if (mode === "raw") {
    return { ...record };
  }

  const out: IDataObject = {};

  const keys =
    mode === "simplified" ? simplifiedFields : [idField, ...selectedFields];

  for (const key of keys) {
    if (key in record && record[key] !== undefined) {
      out[key] = record[key];
    }
  }

  return out;
};

export const applyClientLimit = (
  records: readonly IDataObject[],
  returnAll: boolean,
  limit: number
): IDataObject[] => {
  if (returnAll) {
    return [...records];
  }

  return records.slice(0, Math.max(1, limit));
};
