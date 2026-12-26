import type {
  ICredentialsDecrypted,
  ICredentialTestFunctions,
  INodeCredentialTestResult,
} from "n8n-workflow";

import { asText } from "../Peal/transport/parse.js";

const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/u;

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

    if (BASE64_PATTERN.test(encoded) && encoded.length % 4 === 0) {
      return Buffer.from(encoded, "base64");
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
