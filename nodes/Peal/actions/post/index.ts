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
  asRecordArray,
  asStringArray,
  asText,
  isRecord,
  parseJsonObjectInput,
  readResourceLocatorValue,
  recordMapToList,
  unwrapData,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  deriveOpaqueId,
  discoverWorkspaceId,
  generateOpaqueId,
  pealCommand,
  pealRequest,
  pealView,
} from "../../transport/peal-api.js";
import { isValidTimeZone, resolveIsoTimestamp } from "../../transport/time.js";
import type { ResourceActionModule } from "../types.js";

const MAX_TITLE_LENGTH = 200;

const POST_SIMPLIFIED_FIELDS: readonly string[] = [
  "postId",
  "title",
  "previewText",
  "status",
  "scheduledAt",
  "publishedAt",
  "timeZone",
  "targetCount",
  "partCount",
];

const CONSISTENCY_OPTIONS = [
  {
    name: "Eventual",
    value: "eventual",
  },
  {
    name: "Strong",
    value: "strong",
  },
];

const COMMAND_ADDITIONAL_FIELDS: INodeProperties[] = [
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
    options: CONSISTENCY_OPTIONS,
  },
];

const FOLLOW_UPS_FIELD: INodeProperties = {
  displayName: "Follow-Ups",
  name: "followUps",
  type: "fixedCollection",
  default: {},
  description: "Additional thread or follow-up parts for the post",
  placeholder: "Add Follow-Up",
  typeOptions: {
    multipleValues: true,
  },
  options: [
    {
      displayName: "Follow-Up",
      name: "item",
      values: [
        {
          displayName: "Text",
          name: "text",
          type: "string",
          default: "",
          description: "Text content for this follow-up part",
          required: true,
          typeOptions: {
            rows: 3,
          },
        },
        {
          displayName: "Media IDs",
          name: "mediaIds",
          type: "string",
          default: "",
          description: "Comma-separated list of uploaded Media IDs to attach",
        },
      ],
    },
  ],
};

const MEDIA_FIELD: INodeProperties = {
  displayName: "Media",
  name: "media",
  type: "fixedCollection",
  default: {},
  description: "Uploaded media assets to attach to the primary post part",
  placeholder: "Add Media",
  typeOptions: {
    multipleValues: true,
  },
  options: [
    {
      displayName: "Media Item",
      name: "item",
      values: [
        {
          displayName: "Media ID",
          name: "mediaId",
          type: "string",
          default: "",
          description: "Identifier of an uploaded media asset",
          required: true,
        },
        {
          displayName: "Alt Text",
          name: "altText",
          type: "string",
          default: "",
          description: "Accessibility description for this media asset",
        },
      ],
    },
  ],
};

const postDescription: INodeProperties[] = [
  {
    displayName: "Operation",
    name: "operation",
    type: "options",
    noDataExpression: true,
    default: "create",
    displayOptions: {
      show: {
        resource: ["post"],
      },
    },
    options: [
      {
        action: "Cancel post",
        description: "Cancel a draft or scheduled post",
        name: "Cancel",
        value: "cancel",
      },
      {
        action: "Create post",
        description: "Create a draft, publish immediately, or schedule a post",
        name: "Create",
        value: "create",
      },
      {
        action: "Get post",
        description: "Retrieve a single post by ID",
        name: "Get",
        value: "get",
      },
      {
        action: "Get many posts",
        description: "Retrieve many posts from the workspace",
        name: "Get Many",
        value: "getMany",
      },
      {
        action: "Retry failed post target",
        description: "Retry publishing a failed post target",
        name: "Retry Failed Target",
        value: "retryTarget",
      },
      {
        action: "Schedule post",
        description: "Schedule an existing post for publishing",
        name: "Schedule",
        value: "schedule",
      },
      {
        action: "Submit post for review",
        description: "Submit a draft post for workspace review",
        name: "Submit for Review",
        value: "submitForReview",
      },
      {
        action: "Update post",
        description: "Update content and targets on an existing post",
        name: "Update",
        value: "update",
      },
      {
        action: "Validate post",
        description: "Validate post content against platform rules",
        name: "Validate",
        value: "validate",
      },
    ],
  },
  {
    displayName: "Post",
    name: "postId",
    type: "resourceLocator",
    default: { mode: "list", value: "" },
    description: "Select a post from the workspace or enter its Post ID",
    displayOptions: {
      show: {
        operation: [
          "cancel",
          "get",
          "retryTarget",
          "schedule",
          "submitForReview",
          "update",
        ],
        resource: ["post"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        placeholder: "Select a post...",
        typeOptions: {
          searchable: true,
          searchListMethod: "searchPosts",
        },
      },
      {
        displayName: "By ID",
        name: "id",
        type: "string",
        placeholder: "e.g. post_01abc...",
      },
    ],
    required: true,
  },
  {
    displayName: "Target ID",
    name: "targetId",
    type: "string",
    default: "",
    description: "Identifier of the failed post target to retry",
    displayOptions: {
      show: {
        operation: ["retryTarget"],
        resource: ["post"],
      },
    },
    placeholder: "e.g. tgt_01abc...",
    required: true,
  },
  {
    displayName: "Social Account Names or IDs",
    name: "socialAccountIds",
    type: "multiOptions",
    default: [],
    description:
      'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
    displayOptions: {
      show: {
        operation: ["create", "update"],
        resource: ["post"],
      },
    },
    required: true,
    typeOptions: {
      loadOptionsMethod: "getSocialAccounts",
    },
  },
  {
    displayName: "Platforms",
    name: "platforms",
    type: "multiOptions",
    default: [],
    description: "Target social platforms to validate the post against",
    displayOptions: {
      show: {
        operation: ["validate"],
        resource: ["post"],
      },
    },
    options: [
      { name: "Bluesky", value: "bluesky" },
      { name: "Facebook", value: "facebook" },
      { name: "Instagram", value: "instagram" },
      { name: "LinkedIn", value: "linkedin" },
      { name: "Threads", value: "threads" },
      { name: "TikTok", value: "tiktok" },
      { name: "X", value: "x" },
      { name: "YouTube", value: "youtube" },
    ],
    required: true,
  },
  {
    displayName: "Text",
    name: "text",
    type: "string",
    default: "",
    description: "Primary text body of the post",
    displayOptions: {
      show: {
        operation: ["create", "update", "validate"],
        resource: ["post"],
      },
    },
    typeOptions: {
      rows: 4,
    },
  },
  {
    displayName: "Publish Mode",
    name: "publishMode",
    type: "options",
    default: "draft",
    description:
      "Save as a draft, publish immediately, or schedule for a future date and time",
    displayOptions: {
      show: {
        operation: ["create"],
        resource: ["post"],
      },
    },
    options: [
      { name: "Draft", value: "draft" },
      { name: "Publish Now", value: "now" },
      { name: "Schedule", value: "schedule" },
    ],
  },
  {
    displayName: "Scheduled At",
    name: "scheduledAt",
    type: "dateTime",
    default: "",
    description: "Date and time when Peal should publish the post",
    displayOptions: {
      show: {
        operation: ["create"],
        publishMode: ["schedule"],
        resource: ["post"],
      },
    },
    required: true,
  },
  {
    displayName: "Time Zone",
    name: "timeZone",
    type: "string",
    default: "",
    description:
      "IANA time zone name such as America/New_York; defaults to the workflow time zone",
    displayOptions: {
      show: {
        operation: ["create"],
        publishMode: ["now", "schedule"],
        resource: ["post"],
      },
    },
    placeholder: "e.g. America/New_York",
  },
  {
    displayName: "Scheduled At",
    name: "scheduledAt",
    type: "dateTime",
    default: "",
    description:
      "Date and time when Peal should publish the post. Scheduling a YouTube post without prior human approval requires a browser session.",
    displayOptions: {
      show: {
        operation: ["schedule"],
        resource: ["post"],
      },
    },
    required: true,
  },
  {
    displayName: "Time Zone",
    name: "timeZone",
    type: "string",
    default: "",
    description:
      "IANA time zone name such as America/New_York; defaults to the workflow time zone",
    displayOptions: {
      show: {
        operation: ["schedule"],
        resource: ["post"],
      },
    },
    placeholder: "e.g. America/New_York",
  },
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["post"],
      },
    },
  },
  {
    displayName: "Limit",
    name: "limit",
    type: "number",
    default: 50,
    description: "Max number of results to return",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["post"],
        returnAll: [false],
      },
    },
    typeOptions: {
      minValue: 1,
    },
  },
  {
    displayName: "Output",
    name: "outputMode",
    type: "options",
    default: "simplified",
    description: "Choose how many fields to return for each post",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["post"],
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
    default: [],
    description: "Fields to include alongside the Post ID",
    displayOptions: {
      show: {
        operation: ["getMany"],
        outputMode: ["selectedFields"],
        resource: ["post"],
      },
    },
    options: [
      { name: "Part Count", value: "partCount" },
      { name: "Parts", value: "parts" },
      { name: "Preview Text", value: "previewText" },
      { name: "Published At", value: "publishedAt" },
      { name: "Revision", value: "revision" },
      { name: "Scheduled At", value: "scheduledAt" },
      { name: "Status", value: "status" },
      { name: "Target Count", value: "targetCount" },
      { name: "Targets", value: "targets" },
      { name: "Time Zone", value: "timeZone" },
      { name: "Title", value: "title" },
    ],
  },
  {
    displayName: "Filters",
    name: "filters",
    type: "collection",
    default: {},
    description: "Narrow returned posts by profile, social account, or status",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["post"],
      },
    },
    placeholder: "Add Filter",
    options: [
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description:
          "Filter posts targeting accounts linked to this Profile ID",
      },
      {
        displayName: "Social Account ID",
        name: "socialAccountId",
        type: "string",
        default: "",
        description: "Filter posts targeting this Social Account ID",
      },
      {
        displayName: "Status",
        name: "status",
        type: "options",
        default: "draft",
        description: "Filter posts by lifecycle status",
        options: [
          { name: "Approved", value: "approved" },
          { name: "Cancelled", value: "cancelled" },
          { name: "Draft", value: "draft" },
          { name: "Failed", value: "failed" },
          { name: "In Review", value: "inReview" },
          { name: "Partial Failure", value: "partialFailure" },
          { name: "Published", value: "published" },
          { name: "Publishing", value: "publishing" },
          { name: "Scheduled", value: "scheduled" },
          { name: "Unconfirmed", value: "unconfirmed" },
        ],
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for creating the post",
    displayOptions: {
      show: {
        operation: ["create"],
        resource: ["post"],
      },
    },
    placeholder: "Add Field",
    options: [
      ...COMMAND_ADDITIONAL_FIELDS,
      {
        displayName: "First Comment",
        name: "firstComment",
        type: "string",
        default: "",
        description: "Optional first comment posted on supported platforms",
      },
      FOLLOW_UPS_FIELD,
      {
        displayName: "Idempotency Key",
        name: "idempotencyKey",
        type: "string",
        default: "",
        description:
          "Optional idempotency key to prevent duplicate posts on retry",
      },
      MEDIA_FIELD,
      {
        displayName: "Platform Options",
        name: "platformOptions",
        type: "json",
        default: "{}",
        description:
          "Optional JSON object of platform-specific options keyed by platform or containing a platform field",
      },
      {
        displayName: "Title",
        name: "title",
        type: "string",
        default: "",
        description: "Internal post title up to 200 characters",
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for updating the post",
    displayOptions: {
      show: {
        operation: ["update"],
        resource: ["post"],
      },
    },
    placeholder: "Add Field",
    options: [
      ...COMMAND_ADDITIONAL_FIELDS,
      {
        displayName: "First Comment",
        name: "firstComment",
        type: "string",
        default: "",
        description: "Optional first comment posted on supported platforms",
      },
      FOLLOW_UPS_FIELD,
      MEDIA_FIELD,
      {
        displayName: "Platform Options",
        name: "platformOptions",
        type: "json",
        default: "{}",
        description:
          "Optional JSON object of platform-specific options keyed by platform or containing a platform field",
      },
      {
        displayName: "Title",
        name: "title",
        type: "string",
        default: "",
        description: "Internal post title up to 200 characters",
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for scheduling the post",
    displayOptions: {
      show: {
        operation: ["schedule"],
        resource: ["post"],
      },
    },
    placeholder: "Add Field",
    options: [
      ...COMMAND_ADDITIONAL_FIELDS,
      {
        displayName: "Revision",
        name: "revision",
        type: "number",
        default: 0,
        description:
          "Expected post revision for optimistic concurrency checks (0 for newly created posts)",
        typeOptions: {
          minValue: 0,
        },
      },
    ],
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional command fields",
    displayOptions: {
      show: {
        operation: ["cancel", "submitForReview"],
        resource: ["post"],
      },
    },
    placeholder: "Add Field",
    options: COMMAND_ADDITIONAL_FIELDS,
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    description: "Optional fields for validating the post",
    displayOptions: {
      show: {
        operation: ["validate"],
        resource: ["post"],
      },
    },
    placeholder: "Add Field",
    options: [
      {
        displayName: "Follow-Ups",
        name: "followUps",
        type: "fixedCollection",
        default: {},
        description:
          "Additional thread parts to validate after the primary part",
        placeholder: "Add Follow-Up",
        typeOptions: {
          multipleValues: true,
        },
        options: [
          {
            displayName: "Follow-Up",
            name: "item",
            values: [
              {
                displayName: "Media Metadata",
                name: "mediaMeta",
                type: "json",
                default: "[]",
                description:
                  "Optional JSON array of media metadata objects for this follow-up part",
              },
              {
                displayName: "Text",
                name: "text",
                type: "string",
                default: "",
                description: "Text body for this follow-up part",
                typeOptions: {
                  rows: 3,
                },
              },
            ],
          },
        ],
      },
      {
        displayName: "Media Metadata",
        name: "mediaMeta",
        type: "json",
        default: "[]",
        description:
          "Optional JSON array of media metadata objects to validate on the primary part",
      },
      {
        displayName: "Platform Options",
        name: "platformOptions",
        type: "json",
        default: "{}",
        description:
          "Optional JSON object of platform-specific options keyed by platform or containing a platform field",
      },
    ],
  },
];

const readConsistency = (
  fields: IDataObject
): "eventual" | "strong" | undefined => {
  const value = asText(fields.consistency);

  if (value === "strong" || value === "eventual") {
    return value;
  }

  return undefined;
};

const readRequiredPostId = (
  ctx: IExecuteFunctions,
  itemIndex: number
): string => {
  const postId = readResourceLocatorValue(
    ctx.getNodeParameter("postId", itemIndex, "")
  );

  if (postId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Post ID is required",
      "Select a post from the list or provide a valid Post ID",
      itemIndex
    );
  }

  return postId;
};

const requireScheduledAt = (
  ctx: IExecuteFunctions,
  timeZone: string,
  itemIndex: number
): string => {
  const raw = ctx.getNodeParameter("scheduledAt", itemIndex, "");

  if (raw === undefined || raw === null || raw === "") {
    throw toPealOperationError(
      ctx.getNode(),
      "Scheduled At is required",
      "Provide a valid date and time for scheduling the post",
      itemIndex
    );
  }

  if (!isValidTimeZone(timeZone)) {
    throw toPealOperationError(
      ctx.getNode(),
      "Invalid Time Zone value",
      "Provide a valid IANA time zone in 'Time Zone' such as UTC or America/New_York",
      itemIndex
    );
  }

  const resolved = resolveIsoTimestamp(raw, timeZone);

  if (resolved === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Invalid Scheduled At value",
      "Provide a valid ISO 8601 date and time",
      itemIndex
    );
  }

  return resolved;
};

const parsePlatformOptions = (
  ctx: IExecuteFunctions,
  raw: IDataObject[string],
  itemIndex: number
): IDataObject | undefined => {
  try {
    const parsed = parseJsonObjectInput(raw);

    return parsed === undefined ? undefined : asDataObject(parsed);
  } catch {
    throw toPealOperationError(
      ctx.getNode(),
      "Platform Options must be a valid JSON object",
      "Provide a JSON object keyed by platform name or containing a platform property",
      itemIndex
    );
  }
};

const resolvePlatformOptionForTarget = (
  platformOptions: IDataObject | undefined,
  platform: string
): IDataObject | undefined => {
  if (platformOptions === undefined) {
    return undefined;
  }

  if (asText(platformOptions.platform) === platform) {
    return { ...platformOptions, platform };
  }

  const keyed = platformOptions[platform];

  if (isRecord(keyed)) {
    return { ...asDataObject(keyed), platform };
  }

  return undefined;
};

const parseMediaMetaArray = (
  ctx: IExecuteFunctions,
  raw: IDataObject[string],
  itemIndex: number
): IDataObject[] => {
  if (raw === undefined || raw === null || raw === "") {
    return [];
  }

  if (Array.isArray(raw)) {
    return asRecordArray(raw).map((entry) => asDataObject(entry));
  }

  const text = asText(raw);

  if (text === undefined) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(text);

    if (!Array.isArray(parsed)) {
      throw new TypeError("Expected JSON array");
    }

    return asRecordArray(parsed).map((entry) => asDataObject(entry));
  } catch {
    throw toPealOperationError(
      ctx.getNode(),
      "Media Metadata must be a valid JSON array",
      "Provide a JSON array of media metadata objects",
      itemIndex
    );
  }
};

const buildPostParts = (
  text: string,
  additionalFields: IDataObject
): IDataObject[] => {
  const mediaContainer = isRecord(additionalFields.media)
    ? additionalFields.media
    : undefined;

  const mediaEntries = asRecordArray(mediaContainer?.item);
  const mediaIds: string[] = [];
  const altTextByMediaId: IDataObject = {};
  let hasAltText = false;

  for (const entry of mediaEntries) {
    const mediaId = asText(entry.mediaId);

    if (mediaId !== undefined) {
      mediaIds.push(mediaId);
      const altText = asText(entry.altText);

      if (altText !== undefined) {
        altTextByMediaId[mediaId] = altText;
        hasAltText = true;
      }
    }
  }

  const primaryPart: IDataObject = {
    mediaIds,
    text,
  };

  if (hasAltText) {
    primaryPart.altTextByMediaId = altTextByMediaId;
  }

  const parts: IDataObject[] = [primaryPart];

  const followUpsContainer = isRecord(additionalFields.followUps)
    ? additionalFields.followUps
    : undefined;

  const followUpEntries = asRecordArray(followUpsContainer?.item);

  for (const entry of followUpEntries) {
    const followUpText = asText(entry.text) ?? "";
    const followUpMedia = asStringArray(entry.mediaIds);

    if (followUpText.length > 0 || followUpMedia.length > 0) {
      parts.push({
        mediaIds: followUpMedia,
        text: followUpText,
      });
    }
  }

  return parts;
};

const resolveConnectionPlatforms = async (
  ctx: IExecuteFunctions,
  workspaceId: string,
  socialAccountIds: readonly string[],
  itemIndex: number
): Promise<Map<string, string>> => {
  const view = await pealView(
    ctx,
    "WorkspaceConnections",
    workspaceId,
    undefined,
    itemIndex
  );

  const connections = recordMapToList(view?.connections, "socialAccountId");
  const platformByAccount = new Map<string, string>();

  for (const connection of connections) {
    const accountId = asText(connection.socialAccountId);
    const platform = asText(connection.platform);

    if (accountId !== undefined && platform !== undefined) {
      platformByAccount.set(accountId, platform);
    }
  }

  for (const selectedId of socialAccountIds) {
    if (!platformByAccount.has(selectedId)) {
      throw toPealOperationError(
        ctx.getNode(),
        `Social account '${selectedId}' was not found in workspace connections`,
        "Refresh the Social Account list or verify that the account is connected in Peal",
        itemIndex
      );
    }
  }

  return platformByAccount;
};

const buildTargets = (
  socialAccountIds: readonly string[],
  platformByAccount: ReadonlyMap<string, string>,
  firstComment: string | undefined,
  platformOptions: IDataObject | undefined,
  commandId: string | undefined
): IDataObject[] =>
  socialAccountIds.map((socialAccountId, index) => {
    const platform = platformByAccount.get(socialAccountId) ?? "";

    const target: IDataObject = {
      platform,
      socialAccountId,
      targetId: deriveOpaqueId("tgt", commandId, `${index}:${socialAccountId}`),
    };

    if (firstComment !== undefined) {
      target.firstComment = firstComment;
    }

    const matchedOptions = resolvePlatformOptionForTarget(
      platformOptions,
      platform
    );

    if (matchedOptions !== undefined) {
      target.options = matchedOptions;
    }

    return target;
  });

const readTitle = (
  ctx: IExecuteFunctions,
  additionalFields: IDataObject,
  itemIndex: number
): string | undefined => {
  const title = asText(additionalFields.title);

  if (title !== undefined && title.length > MAX_TITLE_LENGTH) {
    throw toPealOperationError(
      ctx.getNode(),
      `Title must be ${MAX_TITLE_LENGTH} characters or fewer`,
      "Shorten the internal post title to 200 characters or fewer",
      itemIndex
    );
  }

  return title;
};

const executeCreate = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const socialAccountIds = asStringArray(
    ctx.getNodeParameter("socialAccountIds", itemIndex, [])
  );

  if (socialAccountIds.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "At least one Social Account is required",
      "Select one or more connected social accounts before creating a post",
      itemIndex
    );
  }

  const text = asText(ctx.getNodeParameter("text", itemIndex, "")) ?? "";

  const publishMode =
    asText(ctx.getNodeParameter("publishMode", itemIndex, "draft")) ?? "draft";

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const platformByAccount = await resolveConnectionPlatforms(
    ctx,
    workspaceId,
    socialAccountIds,
    itemIndex
  );

  const platformOptions = parsePlatformOptions(
    ctx,
    additionalFields.platformOptions,
    itemIndex
  );

  const timeZone =
    asText(ctx.getNodeParameter("timeZone", itemIndex, "")) ??
    asText(ctx.getTimezone()) ??
    "UTC";

  if (publishMode !== "draft" && !isValidTimeZone(timeZone)) {
    throw toPealOperationError(
      ctx.getNode(),
      "Invalid Time Zone value",
      "Provide a valid IANA time zone in 'Time Zone' such as UTC or America/New_York",
      itemIndex
    );
  }

  const scheduledAtForMode =
    publishMode === "schedule"
      ? requireScheduledAt(ctx, timeZone, itemIndex)
      : undefined;

  const commandId = asText(additionalFields.commandId);
  const title = readTitle(ctx, additionalFields, itemIndex);
  const postId = deriveOpaqueId("post", commandId, "post");

  const input: IDataObject = {
    idempotencyKey:
      asText(additionalFields.idempotencyKey) ??
      deriveOpaqueId("idem", commandId, "idem"),
    parts: buildPostParts(text, additionalFields),
    postId,
    targets: buildTargets(
      socialAccountIds,
      platformByAccount,
      asText(additionalFields.firstComment),
      platformOptions,
      commandId
    ),
    workspaceId,
  };

  if (title !== undefined) {
    input.title = title;
  }

  const consistency = readConsistency(additionalFields);

  const createReceipt = await pealCommand(ctx, "CreatePost", input, {
    commandId,
    consistency,
    itemIndex,
  });

  const createdPostId =
    (isRecord(createReceipt.reply)
      ? asText(createReceipt.reply.postId)
      : undefined) ?? postId;

  if (publishMode === "draft") {
    return {
      ...createReceipt,
      postId: createdPostId,
    };
  }

  const scheduledAt =
    publishMode === "now"
      ? new Date().toISOString()
      : (scheduledAtForMode ?? new Date().toISOString());

  const scheduleCommandId =
    publishMode === "schedule" && commandId !== undefined
      ? `${commandId}:schedule`
      : undefined;

  const scheduleReceipt = await pealCommand(
    ctx,
    "SchedulePost",
    {
      postId: createdPostId,
      scheduledAt,
      timeZone,
      workspaceId,
    },
    {
      commandId: scheduleCommandId,
      consistency,
      itemIndex,
    }
  );

  return {
    createReceipt,
    postId: createdPostId,
    scheduleReceipt,
  };
};

const executeGet = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);
  const postId = readRequiredPostId(ctx, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspacePosts",
    workspaceId,
    undefined,
    itemIndex
  );

  const posts = recordMapToList(view?.posts, "postId");
  const matched = posts.find((post) => asText(post.postId) === postId);

  if (matched === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      `Post '${postId}' was not found`,
      "Verify that the Post ID belongs to this workspace",
      itemIndex
    );
  }

  return matched;
};

const postMatchesAccountSet = (
  post: IDataObject,
  accountIds: ReadonlySet<string>
): boolean => {
  const targets = asRecordArray(post.targets);

  return targets.some((target) => {
    const accountId = asText(target.socialAccountId);

    return accountId !== undefined && accountIds.has(accountId);
  });
};

const executeGetMany = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject[]> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const returnAll =
    asBoolean(ctx.getNodeParameter("returnAll", itemIndex, false)) ?? false;

  const limit = asNumber(ctx.getNodeParameter("limit", itemIndex, 50)) ?? 50;

  const outputMode = readOutputMode(
    ctx.getNodeParameter("outputMode", itemIndex, "simplified")
  );

  const selectedFields = asStringArray(
    ctx.getNodeParameter("selectedFields", itemIndex, [])
  );

  const filters = asDataObject(ctx.getNodeParameter("filters", itemIndex, {}));

  const view = await pealView(
    ctx,
    "WorkspacePosts",
    workspaceId,
    undefined,
    itemIndex
  );

  let posts = recordMapToList(view?.posts, "postId");

  const statusFilter = asText(filters.status);

  if (statusFilter !== undefined) {
    posts = posts.filter((post) => asText(post.status) === statusFilter);
  }

  const socialAccountFilter = asText(filters.socialAccountId);

  if (socialAccountFilter !== undefined) {
    const singleAccountSet = new Set([socialAccountFilter]);

    posts = posts.filter((post) =>
      postMatchesAccountSet(post, singleAccountSet)
    );
  }

  const profileFilter = asText(filters.profileId);

  if (profileFilter !== undefined) {
    const connView = await pealView(
      ctx,
      "WorkspaceConnections",
      workspaceId,
      undefined,
      itemIndex
    );

    const connections = recordMapToList(
      connView?.connections,
      "socialAccountId"
    );

    const profileAccounts = new Set<string>();

    for (const connection of connections) {
      const accountId = asText(connection.socialAccountId);

      if (
        accountId !== undefined &&
        asText(connection.profileId) === profileFilter
      ) {
        profileAccounts.add(accountId);
      }
    }

    posts = posts.filter((post) =>
      postMatchesAccountSet(post, profileAccounts)
    );
  }

  const limited = applyClientLimit(posts, returnAll, limit);

  return limited.map((post) =>
    formatOutputRecord(
      post,
      outputMode,
      POST_SIMPLIFIED_FIELDS,
      selectedFields,
      "postId"
    )
  );
};

const executeSchedule = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);
  const postId = readRequiredPostId(ctx, itemIndex);

  const timeZone =
    asText(ctx.getNodeParameter("timeZone", itemIndex, "")) ??
    asText(ctx.getTimezone()) ??
    "UTC";

  const scheduledAt = requireScheduledAt(ctx, timeZone, itemIndex);

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const input: IDataObject = {
    postId,
    scheduledAt,
    timeZone,
    workspaceId,
  };

  const revision = asNumber(additionalFields.revision);

  if (revision !== undefined) {
    input.revision = revision;
  }

  return await pealCommand(ctx, "SchedulePost", input, {
    commandId: asText(additionalFields.commandId),
    consistency: readConsistency(additionalFields),
    itemIndex,
  });
};

const executeUpdate = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);
  const postId = readRequiredPostId(ctx, itemIndex);

  const socialAccountIds = asStringArray(
    ctx.getNodeParameter("socialAccountIds", itemIndex, [])
  );

  if (socialAccountIds.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "At least one Social Account is required",
      "Select one or more connected social accounts before updating a post",
      itemIndex
    );
  }

  const text = asText(ctx.getNodeParameter("text", itemIndex, "")) ?? "";

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const platformByAccount = await resolveConnectionPlatforms(
    ctx,
    workspaceId,
    socialAccountIds,
    itemIndex
  );

  const platformOptions = parsePlatformOptions(
    ctx,
    additionalFields.platformOptions,
    itemIndex
  );

  const commandId = asText(additionalFields.commandId);
  const title = readTitle(ctx, additionalFields, itemIndex);

  const input: IDataObject = {
    parts: buildPostParts(text, additionalFields),
    postId,
    targets: buildTargets(
      socialAccountIds,
      platformByAccount,
      asText(additionalFields.firstComment),
      platformOptions,
      commandId
    ),
    workspaceId,
  };

  if ("title" in additionalFields) {
    input.title = title ?? "";
  }

  const receipt = await pealCommand(ctx, "UpdatePost", input, {
    commandId,
    consistency: readConsistency(additionalFields),
    itemIndex,
  });

  const revision = isRecord(receipt.reply)
    ? asNumber(receipt.reply.revision)
    : undefined;

  return revision === undefined ? receipt : { ...receipt, revision };
};

const executeValidate = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const platforms = asStringArray(
    ctx.getNodeParameter("platforms", itemIndex, [])
  );

  if (platforms.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "At least one Platform is required",
      "Select one or more target platforms to validate",
      itemIndex
    );
  }

  const text = asText(ctx.getNodeParameter("text", itemIndex, "")) ?? "";

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const mediaMeta = parseMediaMetaArray(
    ctx,
    additionalFields.mediaMeta,
    itemIndex
  );

  const platformOptions = parsePlatformOptions(
    ctx,
    additionalFields.platformOptions,
    itemIndex
  );

  const primaryPart: IDataObject = { text };

  if (mediaMeta.length > 0) {
    primaryPart.media = mediaMeta;
  }

  const parts: IDataObject[] = [primaryPart];

  const followUpsContainer = isRecord(additionalFields.followUps)
    ? additionalFields.followUps
    : undefined;

  for (const entry of asRecordArray(followUpsContainer?.item)) {
    const entryObj = asDataObject(entry);
    const followUpText = asText(entryObj.text) ?? "";

    const followUpMedia = parseMediaMetaArray(
      ctx,
      entryObj.mediaMeta,
      itemIndex
    );

    if (followUpText.length > 0 || followUpMedia.length > 0) {
      const part: IDataObject = { text: followUpText };

      if (followUpMedia.length > 0) {
        part.media = followUpMedia;
      }

      parts.push(part);
    }
  }

  const targets: IDataObject[] = platforms.map((platform) => {
    const target: IDataObject = {
      platform,
      targetId: generateOpaqueId("tgt"),
    };

    const matchedOptions = resolvePlatformOptionForTarget(
      platformOptions,
      platform
    );

    if (matchedOptions !== undefined) {
      target.options = matchedOptions;
    }

    return target;
  });

  const response = await pealRequest(ctx, {
    body: { parts, targets },
    itemIndex,
    method: "POST",
    path: "/v1/posts/validate",
  });

  return asDataObject(unwrapData(response));
};

const executeSimplePostCommand = async (
  ctx: IExecuteFunctions,
  commandName: "CancelPost" | "SubmitPostForReview",
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);
  const postId = readRequiredPostId(ctx, itemIndex);

  const additionalFields = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  return await pealCommand(
    ctx,
    commandName,
    { postId, workspaceId },
    {
      commandId: asText(additionalFields.commandId),
      consistency: readConsistency(additionalFields),
      itemIndex,
    }
  );
};

const executeRetryTarget = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const postId = readRequiredPostId(ctx, itemIndex);
  const targetId = asText(ctx.getNodeParameter("targetId", itemIndex, ""));

  if (targetId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Target ID is required",
      "Provide the Target ID of the failed target to retry",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "POST",
    path: `/v1/posts/${encodeURIComponent(postId)}/targets/${encodeURIComponent(targetId)}/retry`,
  });

  return asDataObject(unwrapData(response));
};

export const postResource: ResourceActionModule = {
  description: postDescription,
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "cancel": {
        return await executeSimplePostCommand(
          ctx,
          "CancelPost",
          itemIndex,
          cache
        );
      }

      case "create": {
        return await executeCreate(ctx, itemIndex, cache);
      }

      case "get": {
        return await executeGet(ctx, itemIndex, cache);
      }

      case "getMany": {
        return await executeGetMany(ctx, itemIndex, cache);
      }

      case "retryTarget": {
        return await executeRetryTarget(ctx, itemIndex);
      }

      case "schedule": {
        return await executeSchedule(ctx, itemIndex, cache);
      }

      case "submitForReview": {
        return await executeSimplePostCommand(
          ctx,
          "SubmitPostForReview",
          itemIndex,
          cache
        );
      }

      case "update": {
        return await executeUpdate(ctx, itemIndex, cache);
      }

      case "validate": {
        return await executeValidate(ctx, itemIndex);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported Post operation '${operation}'`,
          "Select a supported operation from the Post operation dropdown",
          itemIndex
        );
      }
    }
  },
};
