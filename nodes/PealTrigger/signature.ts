import { createHmac, timingSafeEqual } from "node:crypto";

import { decodeWebhookSecret } from "./credential-test.js";

export const DEFAULT_TIMESTAMP_TOLERANCE_SECONDS = 300;

const TIMESTAMP_PATTERN = /^\d+$/u;
const SIGNATURE_VERSION_PREFIX = "v1,";

export type WebhookHeaders = Record<string, string | string[] | undefined>;

export interface SignWebhookPayloadParams {
  id: string;
  rawBody: Buffer | string;
  secret: string;
  timestamp: number | string;
}

export interface VerifyWebhookSignatureParams {
  headers: WebhookHeaders;
  nowSeconds?: number;
  rawBody: Buffer | string;
  secret: string;
  /**
   * Maximum allowed clock skew / replay age in seconds (default 300).
   * Set to 0 to disable timestamp freshness checks.
   */
  toleranceSeconds?: number;
}

export type WebhookVerificationFailureReason =
  | "empty_secret"
  | "malformed"
  | "mismatch"
  | "stale";

export type WebhookVerificationResult =
  | { id: string; ok: true; timestamp: number }
  | { ok: false; reason: WebhookVerificationFailureReason };

const toRawBodyBuffer = (rawBody: Buffer | string): Buffer =>
  Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf-8");

const readHeader = (
  headers: WebhookHeaders,
  targetName: string
): string | undefined => {
  const lowerTarget = targetName.toLowerCase();

  for (const [key, rawValue] of Object.entries(headers)) {
    if (key.toLowerCase() === lowerTarget) {
      const value = Array.isArray(rawValue) ? rawValue[0] : rawValue;

      if (value === undefined) {
        return undefined;
      }

      const trimmed = value.trim();

      return trimmed.length > 0 ? trimmed : undefined;
    }
  }

  return undefined;
};

const computeV1Digest = (
  keyBytes: Buffer,
  id: string,
  timestamp: string,
  rawBody: Buffer
): string => {
  const signedPayload = Buffer.concat([
    Buffer.from(`${id}.${timestamp}.`, "utf-8"),
    rawBody,
  ]);

  return createHmac("sha256", keyBytes).update(signedPayload).digest("base64");
};

const extractV1Candidates = (signatureHeader: string): string[] => {
  const candidates: string[] = [];

  for (const token of signatureHeader.split(/\s+/u)) {
    if (token.startsWith(SIGNATURE_VERSION_PREFIX)) {
      const digest = token.slice(SIGNATURE_VERSION_PREFIX.length);

      if (digest.length > 0) {
        candidates.push(digest);
      }
    }
  }

  return candidates;
};

export const signWebhookPayload = (
  params: SignWebhookPayloadParams
): string => {
  const keyBytes = decodeWebhookSecret(params.secret);

  if (keyBytes.length === 0) {
    throw new Error("Webhook signing secret is empty");
  }

  const digest = computeV1Digest(
    keyBytes,
    params.id,
    String(params.timestamp),
    toRawBodyBuffer(params.rawBody)
  );

  return `${SIGNATURE_VERSION_PREFIX}${digest}`;
};

export const verifyWebhookSignature = (
  params: VerifyWebhookSignatureParams
): WebhookVerificationResult => {
  const keyBytes = decodeWebhookSecret(params.secret);

  if (keyBytes.length === 0) {
    return { ok: false, reason: "empty_secret" };
  }

  const id = readHeader(params.headers, "webhook-id");
  const timestampHeader = readHeader(params.headers, "webhook-timestamp");
  const signatureHeader = readHeader(params.headers, "webhook-signature");

  if (
    id === undefined ||
    timestampHeader === undefined ||
    signatureHeader === undefined
  ) {
    return { ok: false, reason: "malformed" };
  }

  if (!TIMESTAMP_PATTERN.test(timestampHeader)) {
    return { ok: false, reason: "malformed" };
  }

  const parsedTimestamp = Number(timestampHeader);

  if (!Number.isSafeInteger(parsedTimestamp)) {
    return { ok: false, reason: "malformed" };
  }

  const candidates = extractV1Candidates(signatureHeader);

  if (candidates.length === 0) {
    return { ok: false, reason: "malformed" };
  }

  const toleranceSeconds =
    params.toleranceSeconds ?? DEFAULT_TIMESTAMP_TOLERANCE_SECONDS;

  if (toleranceSeconds > 0) {
    const nowSeconds = params.nowSeconds ?? Math.floor(Date.now() / 1000);

    if (Math.abs(nowSeconds - parsedTimestamp) > toleranceSeconds) {
      return { ok: false, reason: "stale" };
    }
  }

  const expectedDigest = computeV1Digest(
    keyBytes,
    id,
    timestampHeader,
    toRawBodyBuffer(params.rawBody)
  );

  const expectedBuffer = Buffer.from(expectedDigest, "utf-8");

  for (const candidate of candidates) {
    const candidateBuffer = Buffer.from(candidate, "utf-8");

    if (
      candidateBuffer.length === expectedBuffer.length &&
      timingSafeEqual(candidateBuffer, expectedBuffer)
    ) {
      return {
        id,
        ok: true,
        timestamp: parsedTimestamp,
      };
    }
  }

  return { ok: false, reason: "mismatch" };
};
