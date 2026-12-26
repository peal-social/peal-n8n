import { createHash } from "node:crypto";

import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";
import { NodeOperationError } from "n8n-workflow";

import {
  toPealApiError,
  toPealOperationError,
} from "../../transport/errors.js";
import {
  asBoolean,
  asDataObject,
  asNumber,
  asRecordArray,
  asText,
  isRecord,
  unwrapData,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  discoverWorkspaceId,
  pealCommand,
  pealRequest,
} from "../../transport/peal-api.js";
import {
  inferSupportedMimeType,
  maxBytesForMimeType,
  putPresignedBytes,
} from "../../transport/presigned-upload.js";
import type { ResourceActionModule } from "../types.js";

const MIN_MULTIPART_PART_BYTES = 5_242_880;

interface PresignedPartInstruction {
  partNumber: number;
  uploadUrl: string;
}

const SUPPORTED_MIME_TYPE_OPTIONS = [
  { description: "MIME type: image/gif", name: "GIF", value: "image/gif" },
  { description: "MIME type: image/jpeg", name: "JPEG", value: "image/jpeg" },
  {
    description: "MIME type: video/mp4",
    name: "MP4 Video",
    value: "video/mp4",
  },
  {
    description: "MIME type: application/pdf",
    name: "PDF",
    value: "application/pdf",
  },
  { description: "MIME type: image/png", name: "PNG", value: "image/png" },
  {
    description: "MIME type: video/quicktime",
    name: "QuickTime Video",
    value: "video/quicktime",
  },
  { description: "MIME type: image/webp", name: "WebP", value: "image/webp" },
];

const mediaDescription: INodeProperties[] = [
  {
    displayName: "Operation",
    name: "operation",
    type: "options",
    noDataExpression: true,
    default: "upload",
    displayOptions: {
      show: {
        resource: ["media"],
      },
    },
    options: [
      {
        action: "Abort media upload",
        description: "Abort an in-progress media upload",
        name: "Abort Upload",
        value: "abortUpload",
      },
      {
        action: "Delete media",
        description: "Delete a media asset from the workspace",
        name: "Delete",
        value: "delete",
      },
      {
        action: "Import media from URL",
        description: "Import a remote media file from a URL",
        name: "Import From URL",
        value: "importFromUrl",
      },
      {
        action: "Renew multipart upload URL",
        description: "Generate fresh presigned URLs for multipart upload parts",
        name: "Renew Upload URLs",
        value: "resignParts",
      },
      {
        action: "Upload media",
        description: "Upload a file to Peal storage",
        name: "Upload",
        value: "upload",
      },
    ],
  },
  {
    displayName: "Media ID",
    name: "mediaId",
    type: "string",
    default: "",
    description: "Identifier of the media asset",
    displayOptions: {
      show: {
        operation: ["abortUpload", "delete", "resignParts"],
        resource: ["media"],
      },
    },
    placeholder: "e.g. med_01abc...",
    required: true,
  },
  {
    displayName: "Source URL",
    name: "sourceUrl",
    type: "string",
    default: "",
    description: "Public HTTPS URL of the media file to import",
    displayOptions: {
      show: {
        operation: ["importFromUrl"],
        resource: ["media"],
      },
    },
    placeholder: "e.g. https://cdn.example.com/photo.jpg",
    required: true,
  },
  {
    displayName: "File Name",
    name: "fileName",
    type: "string",
    default: "",
    description: "File name including extension for the imported media",
    displayOptions: {
      show: {
        operation: ["importFromUrl"],
        resource: ["media"],
      },
    },
    placeholder: "e.g. photo.jpg",
    required: true,
  },
  {
    displayName: "Part Numbers",
    name: "partNumbers",
    type: "string",
    default: "",
    description: "Comma-separated list of 1-based part numbers to renew",
    displayOptions: {
      show: {
        operation: ["resignParts"],
        resource: ["media"],
      },
    },
    placeholder: "e.g. 1, 2, 3",
    required: true,
  },
  {
    displayName: "Input Data Field Name",
    name: "inputDataFieldName",
    type: "string",
    default: "data",
    description: "Name of the incoming field containing the file to upload",
    displayOptions: {
      show: {
        operation: ["upload"],
        resource: ["media"],
      },
    },
    required: true,
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional command fields",
    displayOptions: {
      show: {
        operation: ["delete"],
        resource: ["media"],
      },
    },
    placeholder: "Add Field",
    options: [
      {
        displayName: "Command ID",
        name: "commandId",
        type: "string",
        default: "",
        description: "Optional idempotent command identifier for safe retries",
      },
      {
        displayName: "Consistency",
        name: "consistency",
        type: "options",
        default: "eventual",
        description:
          "Strong waits until list views reflect the write; eventual returns immediately",
        options: [
          { name: "Eventual", value: "eventual" },
          { name: "Strong", value: "strong" },
        ],
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for importing media from a URL",
    displayOptions: {
      show: {
        operation: ["importFromUrl"],
        resource: ["media"],
      },
    },
    placeholder: "Add Field",
    options: [
      {
        displayName: "Idempotency Key",
        name: "idempotencyKey",
        type: "string",
        default: "",
        description:
          "Optional Idempotency-Key header value for safe import retries",
      },
      {
        displayName: "MIME Type",
        name: "mimeType",
        type: "options",
        default: "image/jpeg",
        description: "Explicit MIME type for the imported media file",
        options: SUPPORTED_MIME_TYPE_OPTIONS,
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Optional Profile ID to associate with this media asset",
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for uploading media",
    displayOptions: {
      show: {
        operation: ["upload"],
        resource: ["media"],
      },
    },
    placeholder: "Add Field",
    options: [
      {
        displayName: "File Name",
        name: "fileName",
        type: "string",
        default: "",
        description: "Override the incoming file name",
      },
      {
        displayName: "Multipart",
        name: "multipart",
        type: "boolean",
        default: false,
        description: "Whether to request an S3 multipart upload session",
      },
      {
        displayName: "Part Size (Bytes)",
        name: "partSizeBytes",
        type: "number",
        default: MIN_MULTIPART_PART_BYTES,
        description:
          "Chunk size in bytes for multipart uploads (minimum 5242880 bytes)",
        typeOptions: {
          minValue: MIN_MULTIPART_PART_BYTES,
        },
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Optional Profile ID to associate with this media asset",
      },
    ],
  },
];

const readRequiredMediaId = (
  ctx: IExecuteFunctions,
  itemIndex: number
): string => {
  const mediaId = asText(ctx.getNodeParameter("mediaId", itemIndex, ""));

  if (mediaId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Media ID is required",
      "Provide a valid Media ID",
      itemIndex
    );
  }

  return mediaId;
};

const readConsistency = (
  fields: IDataObject
): "eventual" | "strong" | undefined => {
  const value = asText(fields.consistency);

  if (value === "strong" || value === "eventual") {
    return value;
  }

  return undefined;
};

const extractStringHeaders = (raw: IDataObject[string]) => {
  const pairs: [string, string][] = [];

  if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      const text = asText(value);

      if (text !== undefined) {
        pairs.push([key, text]);
      }
    }
  }

  return Object.fromEntries(pairs);
};

const parsePartInstructions = (
  raw: IDataObject[string]
): PresignedPartInstruction[] => {
  const entries = asRecordArray(raw);
  const instructions: PresignedPartInstruction[] = [];

  for (const entry of entries) {
    const partNumber = asNumber(entry.partNumber);
    const uploadUrl = asText(entry.uploadUrl);

    if (
      partNumber !== undefined &&
      Number.isInteger(partNumber) &&
      partNumber >= 1 &&
      uploadUrl !== undefined
    ) {
      instructions.push({ partNumber, uploadUrl });
    }
  }

  return instructions.toSorted(
    (left, right) => left.partNumber - right.partNumber
  );
};

const abortUploadBestEffort = async (
  ctx: IExecuteFunctions,
  mediaId: string,
  itemIndex: number
): Promise<void> => {
  try {
    await pealRequest(ctx, {
      itemIndex,
      method: "DELETE",
      path: `/v1/media/uploads/${encodeURIComponent(mediaId)}`,
    });
  } catch {
    // Best-effort abort; primary upload rejection is surfaced by caller.
  }
};

const uploadPartsSequentially = async (
  ctx: IExecuteFunctions,
  buffer: Buffer,
  parts: readonly PresignedPartInstruction[],
  partSizeBytes: number,
  index: number,
  collected: IDataObject[],
  itemIndex: number
): Promise<IDataObject[]> => {
  if (index >= parts.length) {
    return collected;
  }

  const part = parts[index];

  if (part === undefined) {
    return collected;
  }

  const start = (part.partNumber - 1) * partSizeBytes;
  const end = Math.min(start + partSizeBytes, buffer.byteLength);
  const slice = buffer.subarray(start, end);

  const result = await putPresignedBytes(ctx, part.uploadUrl, slice, {
    "content-length": String(slice.byteLength),
  });

  const etag = asText(result.etag);

  if (etag === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      `Storage did not return an ETag for part ${part.partNumber}`,
      "Retry the upload or renew multipart upload URLs",
      itemIndex
    );
  }

  collected.push({
    etag,
    partNumber: part.partNumber,
  });

  return await uploadPartsSequentially(
    ctx,
    buffer,
    parts,
    partSizeBytes,
    index + 1,
    collected,
    itemIndex
  );
};

const executeAbortUpload = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const mediaId = readRequiredMediaId(ctx, itemIndex);

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "DELETE",
    path: `/v1/media/uploads/${encodeURIComponent(mediaId)}`,
  });

  return asDataObject(unwrapData(response));
};

const executeDelete = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);
  const mediaId = readRequiredMediaId(ctx, itemIndex);

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const receipt = await pealCommand(
    ctx,
    "DeleteMediaAsset",
    { mediaId, workspaceId },
    {
      commandId: asText(additionalFields.commandId),
      consistency: readConsistency(additionalFields),
      itemIndex,
    }
  );

  return {
    deleted: true,
    mediaId,
    receipt,
  };
};

const executeImportFromUrl = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const sourceUrl = asText(ctx.getNodeParameter("sourceUrl", itemIndex, ""));
  const fileName = asText(ctx.getNodeParameter("fileName", itemIndex, ""));

  if (sourceUrl === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Source URL is required",
      "Provide a public HTTPS URL for the remote media file",
      itemIndex
    );
  }

  if (fileName === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "File Name is required",
      "Provide a file name including extension for the imported media",
      itemIndex
    );
  }

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const body: IDataObject = {
    fileName,
    sourceUrl,
  };

  const mimeType = asText(additionalFields.mimeType);

  if (mimeType !== undefined) {
    body.mimeType = mimeType;
  }

  const profileId = asText(additionalFields.profileId);

  if (profileId !== undefined) {
    body.profileId = profileId;
  }

  const idempotencyKey = asText(additionalFields.idempotencyKey);

  const headers: IDataObject | undefined =
    idempotencyKey === undefined
      ? undefined
      : { "Idempotency-Key": idempotencyKey };

  const response = await pealRequest(ctx, {
    body,
    headers,
    itemIndex,
    method: "POST",
    path: "/v1/media/from-url",
  });

  return asDataObject(unwrapData(response));
};

const parsePartNumbers = (
  ctx: IExecuteFunctions,
  raw: string | undefined,
  itemIndex: number
): number[] => {
  if (raw === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Part Numbers are required",
      "Provide a comma-separated list of positive part numbers such as 1, 2, 3",
      itemIndex
    );
  }

  const tokens = raw
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  if (tokens.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Part Numbers are required",
      "Provide a comma-separated list of positive part numbers such as 1, 2, 3",
      itemIndex
    );
  }

  const numbers: number[] = [];

  for (const token of tokens) {
    const parsed = asNumber(token);

    if (parsed === undefined || !Number.isInteger(parsed) || parsed < 1) {
      throw toPealOperationError(
        ctx.getNode(),
        `Invalid part number '${token}'`,
        "Every part number must be a positive integer",
        itemIndex
      );
    }

    numbers.push(parsed);
  }

  return numbers;
};

const executeResignParts = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const mediaId = readRequiredMediaId(ctx, itemIndex);

  const partNumbers = parsePartNumbers(
    ctx,
    asText(ctx.getNodeParameter("partNumbers", itemIndex, "")),
    itemIndex
  );

  const response = await pealRequest(ctx, {
    body: { partNumbers },
    itemIndex,
    method: "POST",
    path: `/v1/media/uploads/${encodeURIComponent(mediaId)}/parts/resign`,
  });

  return asDataObject(unwrapData(response));
};

const completeSinglePutUpload = async (
  ctx: IExecuteFunctions,
  mediaId: string,
  initData: IDataObject,
  buffer: Buffer,
  sha256: string,
  itemIndex: number
): Promise<IDataObject> => {
  const uploadUrl = asText(initData.uploadUrl);

  if (uploadUrl === undefined) {
    await abortUploadBestEffort(ctx, mediaId, itemIndex);

    throw toPealOperationError(
      ctx.getNode(),
      "Peal did not return a presigned upload URL",
      "Retry initiating the media upload",
      itemIndex
    );
  }

  const uploadHeaders = extractStringHeaders(initData.headers);

  try {
    await putPresignedBytes(ctx, uploadUrl, buffer, uploadHeaders);
  } catch (error) {
    await abortUploadBestEffort(ctx, mediaId, itemIndex);

    throw toPealApiError(ctx.getNode(), error, itemIndex);
  }

  const completeResponse = await pealRequest(ctx, {
    body: { sha256 },
    itemIndex,
    method: "POST",
    path: `/v1/media/uploads/${encodeURIComponent(mediaId)}/complete`,
  });

  return asDataObject(unwrapData(completeResponse));
};

const completeMultipartUpload = async (
  ctx: IExecuteFunctions,
  mediaId: string,
  initData: IDataObject,
  buffer: Buffer,
  sha256: string,
  requestedPartSize: number | undefined,
  itemIndex: number
): Promise<IDataObject> => {
  const parts = parsePartInstructions(initData.parts);

  const rawPartSize =
    asNumber(initData.partSizeBytes) ??
    requestedPartSize ??
    MIN_MULTIPART_PART_BYTES;

  const partSizeBytes =
    rawPartSize >= 1 ? rawPartSize : MIN_MULTIPART_PART_BYTES;

  if (parts.length === 0) {
    await abortUploadBestEffort(ctx, mediaId, itemIndex);

    throw toPealOperationError(
      ctx.getNode(),
      "Peal did not return multipart upload part URLs",
      "Retry initiating the multipart media upload",
      itemIndex
    );
  }

  let completedParts: IDataObject[] = [];

  try {
    completedParts = await uploadPartsSequentially(
      ctx,
      buffer,
      parts,
      partSizeBytes,
      0,
      [],
      itemIndex
    );
  } catch (error) {
    await abortUploadBestEffort(ctx, mediaId, itemIndex);

    if (error instanceof NodeOperationError) {
      throw new NodeOperationError(ctx.getNode(), error, { itemIndex });
    }

    throw toPealApiError(ctx.getNode(), error, itemIndex);
  }

  const completeResponse = await pealRequest(ctx, {
    body: {
      parts: completedParts,
      sha256,
    },
    itemIndex,
    method: "POST",
    path: `/v1/media/uploads/${encodeURIComponent(mediaId)}/complete`,
  });

  return asDataObject(unwrapData(completeResponse));
};

const executeUpload = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const fieldName =
    asText(ctx.getNodeParameter("inputDataFieldName", itemIndex, "data")) ??
    "data";

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const binary = ctx.helpers.assertBinaryData(itemIndex, fieldName);
  const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, fieldName);

  if (buffer.byteLength === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Cannot upload an empty file",
      "Provide a non-empty file in the configured Input Data Field Name",
      itemIndex
    );
  }

  const fileName =
    asText(additionalFields.fileName) ?? asText(binary.fileName) ?? "upload";

  const mimeType = inferSupportedMimeType(binary.mimeType, fileName);

  if (mimeType === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Unsupported media MIME type",
      "Supported types are GIF, JPEG, PNG, WebP, MP4, QuickTime, and PDF",
      itemIndex
    );
  }

  const maxBytes = maxBytesForMimeType(mimeType);

  if (buffer.byteLength > maxBytes) {
    throw toPealOperationError(
      ctx.getNode(),
      `File exceeds the ${maxBytes}-byte size limit for ${mimeType}`,
      "Compress or trim the file before uploading",
      itemIndex
    );
  }

  const sha256 = createHash("sha256").update(buffer).digest("hex");

  const initBody: IDataObject = {
    byteSize: buffer.byteLength,
    fileName,
    mimeType,
  };

  const multipartFlag = asBoolean(additionalFields.multipart);

  if (multipartFlag !== undefined) {
    initBody.multipart = multipartFlag;
  }

  const requestedPartSize = asNumber(additionalFields.partSizeBytes);

  if (requestedPartSize !== undefined) {
    initBody.partSizeBytes = Math.trunc(requestedPartSize);
  }

  const profileId = asText(additionalFields.profileId);

  if (profileId !== undefined) {
    initBody.profileId = profileId;
  }

  const initResponse = await pealRequest(ctx, {
    body: initBody,
    itemIndex,
    method: "POST",
    path: "/v1/media/uploads",
  });

  const initData = asDataObject(unwrapData(initResponse));
  const mediaId = asText(initData.mediaId);
  const uploadMode = asText(initData.uploadMode);

  if (mediaId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Peal did not return a Media ID for the upload session",
      "Retry the upload or inspect your Peal server response",
      itemIndex
    );
  }

  if (uploadMode === "single_put") {
    return await completeSinglePutUpload(
      ctx,
      mediaId,
      initData,
      buffer,
      sha256,
      itemIndex
    );
  }

  if (uploadMode === "s3_multipart") {
    return await completeMultipartUpload(
      ctx,
      mediaId,
      initData,
      buffer,
      sha256,
      requestedPartSize,
      itemIndex
    );
  }

  await abortUploadBestEffort(ctx, mediaId, itemIndex);

  throw toPealOperationError(
    ctx.getNode(),
    `Unsupported upload mode '${uploadMode ?? "unknown"}'`,
    "Verify that your Peal server supports single_put or s3_multipart uploads",
    itemIndex
  );
};

export const mediaResource: ResourceActionModule = {
  description: mediaDescription,
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "abortUpload": {
        return await executeAbortUpload(ctx, itemIndex);
      }

      case "delete": {
        return await executeDelete(ctx, itemIndex, cache);
      }

      case "importFromUrl": {
        return await executeImportFromUrl(ctx, itemIndex);
      }

      case "resignParts": {
        return await executeResignParts(ctx, itemIndex);
      }

      case "upload": {
        return await executeUpload(ctx, itemIndex);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported Media operation '${operation}'`,
          "Select a supported operation from the Media operation dropdown",
          itemIndex
        );
      }
    }
  },
};
