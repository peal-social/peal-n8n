export interface RawBodyRequest {
  rawBody?: Buffer | string;
  readRawBody?: () => Promise<void>;
}

const toNonEmptyBuffer = (
  value: Buffer | string | undefined
): Buffer | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (Buffer.isBuffer(value)) {
    return value.length > 0 ? value : undefined;
  }

  const encoded = Buffer.from(value, "utf-8");

  return encoded.length > 0 ? encoded : undefined;
};

export const readWebhookRawBody = async (
  req: RawBodyRequest
): Promise<Buffer | undefined> => {
  const existing = toNonEmptyBuffer(req.rawBody);

  if (existing !== undefined) {
    return existing;
  }

  if (req.readRawBody !== undefined) {
    try {
      await req.readRawBody();
    } catch {
      return undefined;
    }
  }

  return toNonEmptyBuffer(req.rawBody);
};
