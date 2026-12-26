import type {
  ICredentialsDecrypted,
  ICredentialTestFunctions,
  INodeCredentialTestResult,
} from "n8n-workflow";

import { asText } from "../Peal/transport/parse.js";

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

const decodeBase64Exact = (encoded: string): Buffer | undefined => {
  const cleaned = encoded.replaceAll(/\s+/gu, "");

  if (
    cleaned.length === 0 ||
    cleaned.length % 4 === 1 ||
    !BASE64_PATTERN.test(cleaned)
  ) {
    return undefined;
  }

  const unpadded = cleaned.replace(/[=]+$/u, "");

  if (unpadded.length % 4 === 1) {
    return undefined;
  }

  const padded = unpadded.padEnd(Math.ceil(unpadded.length / 4) * 4, "=");

  return Buffer.from(padded, "base64");
};

export const decodeWebhookSecret = (secret: string): Buffer => {
  const trimmed = secret.trim();

  if (trimmed.length === 0) {
    return Buffer.alloc(0);
  }

  if (trimmed.startsWith("whsec_")) {
    const encoded = trimmed.slice("whsec_".length);

    if (encoded.length === 0) {
      return Buffer.alloc(0);
    }

    const decoded = decodeBase64Exact(encoded);

    if (decoded !== undefined && decoded.length > 0) {
      return decoded;
    }

    return Buffer.from(trimmed, "utf-8");
  }

  return Buffer.from(trimmed, "utf-8");
};

export const pealWebhookCredentialTest =
  async function pealWebhookCredentialTest(
    this: ICredentialTestFunctions,
    credential: ICredentialsDecrypted
  ): Promise<INodeCredentialTestResult> {
    const trimmed = asText(credential.data?.signingSecret);

    if (trimmed === undefined) {
      return await Promise.resolve({
        message:
          "Signing Secret is empty. Copy the secret from Peal Settings → Webhooks",
        status: "Error",
      });
    }

    const keyBytes = decodeWebhookSecret(trimmed);

    if (keyBytes.length === 0) {
      return await Promise.resolve({
        message:
          "Signing Secret did not decode to a valid key. Paste the full whsec_ secret from Peal",
        status: "Error",
      });
    }

    return await Promise.resolve({
      message: "Signing Secret format is valid",
      status: "OK",
    });
  };
