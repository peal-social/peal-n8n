import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
  INodePropertyOptions,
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
  unwrapData,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  discoverWorkspaceId,
  pealRequest,
  pealView,
} from "../../transport/peal-api.js";
import type { ResourceActionModule } from "../types.js";

const PLATFORM_OPTIONS: INodePropertyOptions[] = [
  { name: "Bluesky", value: "bluesky" },
  { name: "Facebook", value: "facebook" },
  { name: "Instagram", value: "instagram" },
  { name: "LinkedIn", value: "linkedin" },
  { name: "Threads", value: "threads" },
  { name: "TikTok", value: "tiktok" },
  { name: "X", value: "x" },
  { name: "YouTube", value: "youtube" },
];

const CONNECTION_SIMPLIFIED_FIELDS = [
  "socialAccountId",
  "platform",
  "displayName",
  "handle",
  "status",
  "profileId",
  "paused",
] as const;

const splitCommaList = (raw: string | undefined): string[] => {
  if (raw === undefined) {
    return [];
  }

  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
};

const connectionOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  displayOptions: {
    show: {
      resource: ["connection"],
    },
  },
  options: [
    {
      action: "Connect bluesky account",
      description:
        "Connect a Bluesky account with an app password. Requires an owner credential with workspace:write.",
      name: "Connect Bluesky",
      value: "connectBluesky",
    },
    {
      action: "Create connect session",
      description:
        "Create a short-lived social OAuth connect session. Requires an owner role with workspace:write.",
      name: "Create Connect Session",
      value: "createConnectSession",
    },
    {
      action: "Finalize connect session",
      description:
        "Complete a headless connect session by choosing connected accounts to keep. Requires an owner role with workspace:write.",
      name: "Finalize Connect Session",
      value: "finalizeConnectSession",
    },
    {
      action: "Get connection",
      description: "Retrieve a connected social account from the workspace",
      name: "Get",
      value: "get",
    },
    {
      action: "Get connect session",
      description: "Retrieve the status and details of a connect session",
      name: "Get Connect Session",
      value: "getConnectSession",
    },
    {
      action: "Get many connections",
      description: "Retrieve many connected social accounts from the workspace",
      name: "Get Many",
      value: "getMany",
    },
  ],
  default: "getMany",
};

const connectBlueskyFields: INodeProperties[] = [
  {
    displayName: "Identifier",
    name: "identifier",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. northstar.bsky.social",
    description:
      "Bluesky handle or DID to connect. Requires an owner credential with workspace:write.",
    displayOptions: {
      show: {
        operation: ["connectBluesky"],
        resource: ["connection"],
      },
    },
  },
  {
    displayName: "App Password",
    name: "appPassword",
    type: "string",
    typeOptions: {
      password: true,
    },
    required: true,
    default: "",
    description: "Bluesky app password encrypted and stored by Peal",
    displayOptions: {
      show: {
        operation: ["connectBluesky"],
        resource: ["connection"],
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
        operation: ["connectBluesky"],
        resource: ["connection"],
      },
    },
    options: [
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Profile ID to associate with this Bluesky account",
      },
      {
        displayName: "Service URL",
        name: "serviceUrl",
        type: "string",
        default: "",
        placeholder: "https://bsky.social",
        description: "Custom AT Protocol PDS service URL",
      },
    ],
  },
];

const createConnectSessionFields: INodeProperties[] = [
  {
    displayName: "Profile",
    name: "profileId",
    type: "resourceLocator",
    required: true,
    default: { mode: "list", value: "" },
    description:
      "Customer profile to attach connected accounts to. Requires an owner role with workspace:write.",
    displayOptions: {
      show: {
        operation: ["createConnectSession"],
        resource: ["connection"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchListMethod: "searchProfiles",
          searchable: true,
        },
      },
      {
        displayName: "By ID",
        name: "id",
        type: "string",
        placeholder: "e.g. prof_123",
      },
    ],
  },
  {
    displayName: "Platform",
    name: "platform",
    type: "options",
    required: true,
    default: "linkedin",
    description: "Social platform to connect during this session",
    displayOptions: {
      show: {
        operation: ["createConnectSession"],
        resource: ["connection"],
      },
    },
    options: PLATFORM_OPTIONS,
  },
  {
    displayName: "Redirect URL",
    name: "redirectUrl",
    type: "string",
    required: true,
    default: "",
    placeholder: "https://app.example.com/callback",
    description: "URL to redirect the customer to after authorization",
    displayOptions: {
      show: {
        operation: ["createConnectSession"],
        resource: ["connection"],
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
        operation: ["createConnectSession"],
        resource: ["connection"],
      },
    },
    options: [
      {
        displayName: "Credentials Mode",
        name: "credentialsMode",
        type: "options",
        default: "managed_oauth",
        description: "OAuth app credentials mode to use for this session",
        options: [
          { name: "BYO Credentials", value: "byo_credentials" },
          { name: "Managed OAuth", value: "managed_oauth" },
        ],
      },
      {
        displayName: "Headless",
        name: "headless",
        type: "boolean",
        default: false,
        description:
          "Whether to return candidate accounts for programmatic selection instead of showing a hosted picker",
      },
      {
        displayName: "Idempotency Key",
        name: "idempotencyKey",
        type: "string",
        default: "",
        description:
          "Optional key sent in the Idempotency-Key header to make retries safe",
      },
      {
        displayName: "Scopes",
        name: "scopes",
        type: "string",
        default: "",
        placeholder: "e.g. r_liteprofile, w_member_social",
        description:
          "Comma-separated OAuth scopes to request from the platform",
      },
      {
        displayName: "TTL Seconds",
        name: "ttlSeconds",
        type: "number",
        default: 900,
        typeOptions: {
          maxValue: 3600,
          minValue: 60,
        },
        description: "Session lifetime in seconds (between 60 and 3600)",
      },
    ],
  },
];

const finalizeConnectSessionFields: INodeProperties[] = [
  {
    displayName: "Session ID",
    name: "sessionId",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. cs_123",
    description:
      "Connect session ID to finalize. Requires an owner role with workspace:write.",
    displayOptions: {
      show: {
        operation: ["finalizeConnectSession"],
        resource: ["connection"],
      },
    },
  },
  {
    displayName: "Selected Account IDs",
    name: "selectedAccountIds",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. ext_acc_1, ext_acc_2",
    description:
      "Comma-separated list of external account IDs to keep from the connect session",
    displayOptions: {
      show: {
        operation: ["finalizeConnectSession"],
        resource: ["connection"],
      },
    },
  },
];

const getConnectionFields: INodeProperties[] = [
  {
    displayName: "Social Account",
    name: "socialAccountId",
    type: "resourceLocator",
    required: true,
    default: { mode: "list", value: "" },
    description: "Connected social account to retrieve",
    displayOptions: {
      show: {
        operation: ["get"],
        resource: ["connection"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchListMethod: "searchConnections",
          searchable: true,
        },
      },
      {
        displayName: "By ID",
        name: "id",
        type: "string",
        placeholder: "e.g. soc_123",
      },
    ],
  },
];

const getConnectSessionFields: INodeProperties[] = [
  {
    displayName: "Session ID",
    name: "sessionId",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. cs_123",
    description: "Connect session ID to retrieve",
    displayOptions: {
      show: {
        operation: ["getConnectSession"],
        resource: ["connection"],
      },
    },
  },
];

const getManyConnectionsFields: INodeProperties[] = [
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["connection"],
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
        resource: ["connection"],
        returnAll: [false],
      },
    },
  },
  {
    displayName: "Output",
    name: "outputMode",
    type: "options",
    default: "simplified",
    description: "How much data to include for each returned connection",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["connection"],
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
    default: ["displayName", "handle", "platform", "status"],
    description: "Fields to include alongside the socialAccountId",
    displayOptions: {
      show: {
        operation: ["getMany"],
        outputMode: ["selectedFields"],
        resource: ["connection"],
      },
    },
    options: [
      { name: "Display Name", value: "displayName" },
      { name: "Handle", value: "handle" },
      { name: "Login Kind", value: "loginKind" },
      { name: "Paused", value: "paused" },
      { name: "Platform", value: "platform" },
      { name: "Profile ID", value: "profileId" },
      { name: "Status", value: "status" },
      { name: "Token Expires At", value: "tokenExpiresAt" },
      { name: "X Analytics Opt-In", value: "xAnalyticsOptIn" },
    ],
  },
  {
    displayName: "Filters",
    name: "filters",
    type: "collection",
    placeholder: "Add Filter",
    default: {},
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["connection"],
      },
    },
    options: [
      {
        displayName: "Platform",
        name: "platform",
        type: "options",
        default: "bluesky",
        description: "Filter connections by social platform",
        options: PLATFORM_OPTIONS,
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Filter connections belonging to a specific profile ID",
      },
      {
        displayName: "Status",
        name: "status",
        type: "options",
        default: "active",
        description: "Filter connections by connection status",
        options: [
          { name: "Active", value: "active" },
          { name: "Disconnected", value: "disconnected" },
          { name: "Expiring Soon", value: "expiringSoon" },
          { name: "Needs Reconnect", value: "needsReconnect" },
        ],
      },
    ],
  },
];

const executeConnectBluesky = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const identifier = asText(ctx.getNodeParameter("identifier", itemIndex));
  const appPassword = asText(ctx.getNodeParameter("appPassword", itemIndex));

  if (identifier === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Identifier is required",
      "Provide a Bluesky handle or DID to connect",
      itemIndex
    );
  }

  if (appPassword === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "App Password is required",
      "Provide a valid Bluesky app password",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const body: IDataObject = {
    appPassword,
    identifier,
  };

  const profileId = asText(additional.profileId);

  if (profileId !== undefined) {
    body.profileId = profileId;
  }

  const serviceUrl = asText(additional.serviceUrl);

  if (serviceUrl !== undefined) {
    body.serviceUrl = serviceUrl;
  }

  const response = await pealRequest(ctx, {
    body,
    itemIndex,
    method: "POST",
    path: "/v1/connections/bluesky/app-password",
  });

  return asDataObject(unwrapData(response));
};

const executeCreateConnectSession = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const profileId = readResourceLocatorValue(
    ctx.getNodeParameter("profileId", itemIndex)
  );

  const platform = asText(ctx.getNodeParameter("platform", itemIndex));
  const redirectUrl = asText(ctx.getNodeParameter("redirectUrl", itemIndex));

  if (profileId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Profile ID is required",
      "Select a profile or enter a valid Profile ID",
      itemIndex
    );
  }

  if (platform === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Platform is required",
      "Choose one of the supported Peal social platforms",
      itemIndex
    );
  }

  if (redirectUrl === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Redirect URL is required",
      "Provide the callback URL to return customers to after connecting",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const body: IDataObject = {
    platform,
    profileId,
    redirectUrl,
  };

  const credentialsMode = asText(additional.credentialsMode);

  if (credentialsMode !== undefined) {
    body.credentialsMode = credentialsMode;
  }

  const headless = asBoolean(additional.headless);

  if (headless !== undefined) {
    body.headless = headless;
  }

  const scopes = splitCommaList(asText(additional.scopes));

  if (scopes.length > 0) {
    body.scopes = scopes;
  }

  const ttlSeconds = asNumber(additional.ttlSeconds);

  if (ttlSeconds !== undefined) {
    body.ttlSeconds = ttlSeconds;
  }

  const idempotencyKey = asText(additional.idempotencyKey);

  const headers: IDataObject | undefined =
    idempotencyKey === undefined
      ? undefined
      : { "Idempotency-Key": idempotencyKey };

  const response = await pealRequest(ctx, {
    body,
    headers,
    itemIndex,
    method: "POST",
    path: "/v1/connect-sessions",
  });

  return asDataObject(unwrapData(response));
};

const executeFinalizeConnectSession = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const sessionId = asText(ctx.getNodeParameter("sessionId", itemIndex));

  const selectedAccountIds = splitCommaList(
    asText(ctx.getNodeParameter("selectedAccountIds", itemIndex))
  );

  if (sessionId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Session ID is required",
      "Provide the connect session ID to finalize",
      itemIndex
    );
  }

  if (selectedAccountIds.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "At least one account ID is required",
      "Provide one or more comma-separated external account IDs to keep",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    body: { selectedAccountIds },
    itemIndex,
    method: "POST",
    path: `/v1/connect-sessions/${encodeURIComponent(sessionId)}/finalize`,
  });

  return asDataObject(unwrapData(response));
};

const executeGetConnection = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const socialAccountId = readResourceLocatorValue(
    ctx.getNodeParameter("socialAccountId", itemIndex)
  );

  if (socialAccountId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Social Account ID is required",
      "Select a connected account or provide its Social Account ID",
      itemIndex
    );
  }

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceConnections",
    workspaceId,
    undefined,
    itemIndex
  );

  const connections = recordMapToList(view?.connections, "socialAccountId");

  const found = connections.find(
    (entry) => asText(entry.socialAccountId) === socialAccountId
  );

  if (found === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      `Connection '${socialAccountId}' was not found`,
      "Verify that the Social Account ID exists in this workspace",
      itemIndex
    );
  }

  return found;
};

const executeGetConnectSession = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const sessionId = asText(ctx.getNodeParameter("sessionId", itemIndex));

  if (sessionId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Session ID is required",
      "Provide the connect session ID to retrieve",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path: `/v1/connect-sessions/${encodeURIComponent(sessionId)}`,
  });

  return asDataObject(unwrapData(response));
};

const executeGetManyConnections = async (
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

  const filters = asDataObject(ctx.getNodeParameter("filters", itemIndex, {}));
  const platformFilter = asText(filters.platform);
  const profileFilter = asText(filters.profileId);
  const statusFilter = asText(filters.status);

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceConnections",
    workspaceId,
    undefined,
    itemIndex
  );

  const connections = recordMapToList(view?.connections, "socialAccountId");

  const filtered = connections.filter((entry) => {
    if (
      platformFilter !== undefined &&
      asText(entry.platform) !== platformFilter
    ) {
      return false;
    }

    if (
      profileFilter !== undefined &&
      asText(entry.profileId) !== profileFilter
    ) {
      return false;
    }

    if (statusFilter !== undefined && asText(entry.status) !== statusFilter) {
      return false;
    }

    return true;
  });

  const limited = applyClientLimit(filtered, returnAll, limit);

  return limited.map((entry) =>
    formatOutputRecord(
      entry,
      outputMode,
      CONNECTION_SIMPLIFIED_FIELDS,
      selectedFields,
      "socialAccountId"
    )
  );
};

export const connectionResource: ResourceActionModule = {
  description: [
    connectionOperations,
    ...connectBlueskyFields,
    ...createConnectSessionFields,
    ...finalizeConnectSessionFields,
    ...getConnectionFields,
    ...getConnectSessionFields,
    ...getManyConnectionsFields,
  ],
  execute: async (ctx, operation, itemIndex, cache) => {
    if (operation === "connectBluesky") {
      return await executeConnectBluesky(ctx, itemIndex);
    }

    if (operation === "createConnectSession") {
      return await executeCreateConnectSession(ctx, itemIndex);
    }

    if (operation === "finalizeConnectSession") {
      return await executeFinalizeConnectSession(ctx, itemIndex);
    }

    if (operation === "get") {
      return await executeGetConnection(ctx, itemIndex, cache);
    }

    if (operation === "getConnectSession") {
      return await executeGetConnectSession(ctx, itemIndex);
    }

    if (operation === "getMany") {
      return await executeGetManyConnections(ctx, itemIndex, cache);
    }

    throw toPealOperationError(
      ctx.getNode(),
      `Unsupported connection operation '${operation}'`,
      "Select a supported Connection operation from the Operation dropdown",
      itemIndex
    );
  },
};
