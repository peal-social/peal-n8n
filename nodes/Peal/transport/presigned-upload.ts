import type { IExecuteFunctions, IHttpRequestOptions } from "n8n-workflow";

import { asText, isRecord } from "./parse.js";

export type SupportedMediaMimeType =
  | "application/pdf"
  | "image/gif"
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "video/mp4"
  | "video/quicktime";

const SUPPORTED_MIME_MAP = new Map<string, SupportedMediaMimeType>([
  ["application/pdf", "application/pdf"],
  ["image/gif", "image/gif"],
  ["image/jpeg", "image/jpeg"],
  ["image/png", "image/png"],
  ["image/webp", "image/webp"],
  ["video/mp4", "video/mp4"],
  ["video/quicktime", "video/quicktime"],
]);

const EXTENSION_MIME_MAP = new Map<string, SupportedMediaMimeType>([
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["mov", "video/quicktime"],
  ["mp4", "video/mp4"],
  ["pdf", "application/pdf"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
const MAX_PDF_BYTES = 100 * 1024 * 1024;
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

export interface PresignedPutResult {
  etag?: string;
  statusCode?: number;
}

export const inferSupportedMimeType = (
  mimeType: string | undefined,
  fileName: string | undefined
): SupportedMediaMimeType | undefined => {
  const normalized = asText(mimeType)?.split(";")[0]?.trim().toLowerCase();

  if (normalized !== undefined) {
    const direct = SUPPORTED_MIME_MAP.get(normalized);

    if (direct !== undefined) {
      return direct;
    }
  }

  const name = asText(fileName)?.toLowerCase();

  if (name === undefined) {
    return undefined;
  }

  const dotIndex = name.lastIndexOf(".");

  if (dotIndex === -1 || dotIndex === name.length - 1) {
    return undefined;
  }

  return EXTENSION_MIME_MAP.get(name.slice(dotIndex + 1));
};

export const maxBytesForMimeType = (
  mimeType: SupportedMediaMimeType
): number => {
  if (mimeType.startsWith("image/")) {
    return MAX_IMAGE_BYTES;
  }

  if (mimeType === "application/pdf") {
    return MAX_PDF_BYTES;
  }

  return MAX_VIDEO_BYTES;
};

const readHeaderCaseInsensitive = (
  headers: Record<string, unknown>,
  name: string
): string | undefined => {
  const target = name.toLowerCase();

  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      return asText(value);
    }
  }

  return undefined;
};

/**
 * Sends raw binary bytes directly to a presigned S3 upload URL without Peal credentials.
 * Kept isolated from `getCredentials()` to satisfy `@n8n/community-nodes/no-http-request-with-manual-auth`.
 */
export const putPresignedBytes = async (
  ctx: IExecuteFunctions,
  url: string,
  body: Buffer,
  headers: Record<string, string>
): Promise<PresignedPutResult> => {
  const requestOptions: IHttpRequestOptions = {
    body,
    headers,
    json: false,
    method: "PUT",
    returnFullResponse: true,
    url,
  };

  const response: unknown = await ctx.helpers.httpRequest(requestOptions);

  if (!isRecord(response)) {
    return {};
  }

  const etag = isRecord(response.headers)
    ? readHeaderCaseInsensitive(response.headers, "etag")
    : undefined;

  const statusCode =
    typeof response.statusCode === "number" ? response.statusCode : undefined;

  return { etag, statusCode };
};
