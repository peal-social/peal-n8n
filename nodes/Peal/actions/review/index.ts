import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import {
  applyClientLimit,
  formatOutputRecord,
  readOutputMode,
} from "../../transport/output.js";
import {
  asBoolean,
  asDataObject,
  asNumber,
  asStringArray,
  asText,
  readResourceLocatorValue,
  recordMapToList,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  discoverWorkspaceId,
  generateOpaqueId,
  pealCommand,
  pealView,
} from "../../transport/peal-api.js";
import { resolveIsoTimestamp } from "../../transport/time.js";
import type { ResourceActionModule } from "../types.js";

const REVIEW_SIMPLIFIED_FIELDS = [
  "reviewBatchId",
  "title",
  "status",
  "postCount",
  "decidedCount",
  "expiresAt",
] as const;

const MAX_POSTS_PER_BATCH = 100;

const readConsistency = (
  value: string | undefined
): "eventual" | "strong" | undefined => {
  if (value === "eventual" || value === "strong") {
    return value;
  }

  return undefined;
};

const splitCommaList = (raw: string | undefined): string[] => {
  if (raw === undefined) {
    return [];
  }

  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
};

const reviewOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  displayOptions: {
    show: {
      resource: ["review"],
    },
  },
  options: [
    {
      action: "Create review batch",
      description: "Group up to 100 posts into a client review link",
      name: "Create Batch",
      value: "createBatch",
    },
    {
      action: "Get many review batches",
      description: "Retrieve many review batches from the workspace",
      name: "Get Many",
      value: "getMany",
    },
    {
      action: "Revoke review batch",
      description:
        "Turn off a client review link while keeping prior decisions",
      name: "Revoke Batch",
      value: "revokeBatch",
    },
  ],
  default: "getMany",
};

const createBatchFields: INodeProperties[] = [
  {
    displayName: "Title",
    name: "title",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. Week of Dec 15-21",
    description: "Title shown to clients on the review batch page",
    displayOptions: {
      show: {
        operation: ["createBatch"],
        resource: ["review"],
      },
    },
  },
  {
    displayName: "Post IDs",
    name: "postIds",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. post_1, post_2",
    description:
      "Comma-separated list of up to 100 post IDs to include in the review batch",
    displayOptions: {
      show: {
        operation: ["createBatch"],
        resource: ["review"],
      },
    },
  },
  {
    displayName: "Expires At",
    name: "expiresAt",
    type: "dateTime",
    required: true,
    default: "",
    description:
      "ISO 8601 timestamp when the review link expires (at most 30 days ahead)",
    displayOptions: {
      show: {
        operation: ["createBatch"],
        resource: ["review"],
      },
    },
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    placeholder: "Add Field",
    default: {},
    displayOptions: {
      show: {
        operation: ["createBatch"],
        resource: ["review"],
      },
    },
    options: [
      {
        displayName: "Command ID",
        name: "commandId",
        type: "string",
        default: "",
        description: "Optional idempotency ID for safe command retries",
      },
      {
        displayName: "Consistency",
        name: "consistency",
        type: "options",
        default: "strong",
        description: "Read-after-write consistency mode",
        options: [
          { name: "Eventual", value: "eventual" },
          { name: "Strong", value: "strong" },
        ],
      },
      {
        displayName: "Review Batch ID",
        name: "reviewBatchId",
        type: "string",
        default: "",
        placeholder: "e.g. rev_wk51_northstar",
        description:
          "Optional custom opaque identifier; auto-generated when omitted",
      },
    ],
  },
];

const getManyReviewFields: INodeProperties[] = [
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["review"],
      },
    },
  },
  {
    displayName: "Limit",
    name: "limit",
    type: "number",
    default: 50,
    typeOptions: {
      minValue: 1,
    },
    description: "Max number of results to return",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["review"],
        returnAll: [false],
      },
    },
  },
  {
    displayName: "Output",
    name: "outputMode",
    type: "options",
    default: "simplified",
    description: "How much data to include for each returned review batch",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["review"],
      },
    },
    options: [
      { name: "Raw", value: "raw" },
      { name: "Selected Fields", value: "selectedFields" },
      { name: "Simplified", value: "simplified" },
    ],
  },
  {
    displayName: "Fields",
    name: "selectedFields",
    type: "multiOptions",
    default: ["title", "status", "postCount", "decidedCount"],
    description: "Fields to include alongside the reviewBatchId",
    displayOptions: {
      show: {
        operation: ["getMany"],
        outputMode: ["selectedFields"],
        resource: ["review"],
      },
    },
    options: [
      { name: "Answered Revisions", value: "answeredRevisions" },
      { name: "Decided Count", value: "decidedCount" },
      { name: "Expires At", value: "expiresAt" },
      { name: "Post Count", value: "postCount" },
      { name: "Status", value: "status" },
      { name: "Title", value: "title" },
    ],
  },
];

const revokeBatchFields: INodeProperties[] = [
  {
    displayName: "Review Batch",
    name: "reviewBatchId",
    type: "resourceLocator",
    required: true,
    default: { mode: "list", value: "" },
    description: "Review batch to revoke",
    displayOptions: {
      show: {
        operation: ["revokeBatch"],
        resource: ["review"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchListMethod: "searchReviewBatches",
          searchable: true,
        },
      },
      {
        displayName: "By ID",
        name: "id",
        type: "string",
        placeholder: "e.g. rev_123",
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    placeholder: "Add Field",
    default: {},
    displayOptions: {
      show: {
        operation: ["revokeBatch"],
        resource: ["review"],
      },
    },
    options: [
      {
        displayName: "Command ID",
        name: "commandId",
        type: "string",
        default: "",
        description: "Optional idempotency ID for safe command retries",
      },
      {
        displayName: "Consistency",
        name: "consistency",
        type: "options",
        default: "strong",
        description: "Read-after-write consistency mode",
        options: [
          { name: "Eventual", value: "eventual" },
          { name: "Strong", value: "strong" },
        ],
      },
    ],
  },
];

const executeCreateBatch = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const title = asText(ctx.getNodeParameter("title", itemIndex));

  const postIds = splitCommaList(
    asText(ctx.getNodeParameter("postIds", itemIndex))
  );

  const rawExpiresAt = ctx.getNodeParameter("expiresAt", itemIndex);
  const workflowTimeZone = asText(ctx.getTimezone()) ?? "UTC";
  const expiresAt = resolveIsoTimestamp(rawExpiresAt, workflowTimeZone);

  if (title === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Title is required",
      "Provide a title for the review batch",
      itemIndex
    );
  }

  if (postIds.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "At least one Post ID is required",
      "Provide one or more comma-separated post IDs for this review batch",
      itemIndex
    );
  }

  if (postIds.length > MAX_POSTS_PER_BATCH) {
    throw toPealOperationError(
      ctx.getNode(),
      "Too many posts in review batch",
      "A single review batch can contain at most 100 posts",
      itemIndex
    );
  }

  if (expiresAt === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Expires At is required",
      "Provide an ISO 8601 expiration timestamp up to 30 days ahead",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const reviewBatchId =
    asText(additional.reviewBatchId) ?? generateOpaqueId("rev");

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  return await pealCommand(
    ctx,
    "CreateReviewBatch",
    {
      expiresAt,
      postIds,
      reviewBatchId,
      title,
      workspaceId,
    },
    {
      commandId: asText(additional.commandId),
      consistency: readConsistency(asText(additional.consistency)),
      itemIndex,
    }
  );
};

const executeGetManyReviews = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject[]> => {
  const returnAll =
    asBoolean(ctx.getNodeParameter("returnAll", itemIndex, false)) ?? false;

  const limit = asNumber(ctx.getNodeParameter("limit", itemIndex, 50)) ?? 50;

  const outputMode = readOutputMode(
    ctx.getNodeParameter("outputMode", itemIndex, "simplified")
  );

  const selectedFields =
    outputMode === "selectedFields"
      ? asStringArray(ctx.getNodeParameter("selectedFields", itemIndex, []))
      : [];

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceReviews",
    workspaceId,
    undefined,
    itemIndex
  );

  const batches = recordMapToList(view?.batches, "reviewBatchId");
  const limited = applyClientLimit(batches, returnAll, limit);

  return limited.map((entry) =>
    formatOutputRecord(
      entry,
      outputMode,
      REVIEW_SIMPLIFIED_FIELDS,
      selectedFields,
      "reviewBatchId"
    )
  );
};

const executeRevokeBatch = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const reviewBatchId = readResourceLocatorValue(
    ctx.getNodeParameter("reviewBatchId", itemIndex)
  );

  if (reviewBatchId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Review Batch ID is required",
      "Select a review batch or provide a valid Review Batch ID",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  return await pealCommand(
    ctx,
    "RevokeReviewBatch",
    {
      reviewBatchId,
      workspaceId,
    },
    {
      commandId: asText(additional.commandId),
      consistency: readConsistency(asText(additional.consistency)),
      itemIndex,
    }
  );
};

export const reviewResource: ResourceActionModule = {
  description: [
    reviewOperations,
    ...createBatchFields,
    ...getManyReviewFields,
    ...revokeBatchFields,
  ],
  execute: async (ctx, operation, itemIndex, cache) => {
    if (operation === "createBatch") {
      return await executeCreateBatch(ctx, itemIndex, cache);
    }

    if (operation === "getMany") {
      return await executeGetManyReviews(ctx, itemIndex, cache);
    }

    if (operation === "revokeBatch") {
      return await executeRevokeBatch(ctx, itemIndex, cache);
    }

    throw toPealOperationError(
      ctx.getNode(),
      `Unsupported review operation '${operation}'`,
      "Select a supported Review operation from the Operation dropdown",
      itemIndex
    );
  },
};
