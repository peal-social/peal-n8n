import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
  INodePropertyOptions,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import { formatOutputRecord, readOutputMode } from "../../transport/output.js";
import {
  asBoolean,
  asDataObject,
  asNumber,
  asStringArray,
  asText,
  asTextOrNumber,
  isRecord,
  recordMapToList,
  unwrapData,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  discoverWorkspaceId,
  pealPaginateRest,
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

const AD_NETWORK_OPTIONS: INodePropertyOptions[] = [
  { name: "Google", value: "google" },
  { name: "Meta", value: "meta" },
  { name: "TikTok", value: "tiktok" },
  { name: "X", value: "x" },
];

const ACCOUNT_METRIC_SIMPLIFIED_FIELDS = [
  "connectionId",
  "platform",
  "snapshotDate",
  "followersCount",
  "followersDelta",
  "impressions",
  "reach",
  "views",
  "websiteClicks",
];

const ACCOUNT_METRIC_FIELD_OPTIONS: INodePropertyOptions[] = [
  { name: "Connection ID", value: "connectionId" },
  { name: "Delta Sequence", value: "deltaSeq" },
  { name: "Followers Count", value: "followersCount" },
  { name: "Followers Delta", value: "followersDelta" },
  { name: "Impressions", value: "impressions" },
  { name: "Is Finalized", value: "isFinalized" },
  { name: "Organization ID", value: "organizationId" },
  { name: "Platform", value: "platform" },
  { name: "Profile ID", value: "profileId" },
  { name: "Profile Views", value: "profileViews" },
  { name: "Reach", value: "reach" },
  { name: "Scope", value: "scope" },
  { name: "Snapshot Date", value: "snapshotDate" },
  { name: "Synced At", value: "syncedAt" },
  { name: "Views", value: "views" },
  { name: "Website Clicks", value: "websiteClicks" },
];

const POST_METRIC_SIMPLIFIED_FIELDS = [
  "platformPostId",
  "postId",
  "platform",
  "connectionId",
  "snapshotDate",
  "impressions",
  "views",
  "likes",
  "comments",
  "shares",
];

const POST_METRIC_FIELD_OPTIONS: INodePropertyOptions[] = [
  { name: "Average Watch Time (Ms)", value: "avgWatchTimeMs" },
  { name: "Clicks", value: "clicks" },
  { name: "Comments", value: "comments" },
  { name: "Completion Rate", value: "completionRate" },
  { name: "Connection ID", value: "connectionId" },
  { name: "Delta Sequence", value: "deltaSeq" },
  { name: "Granularity", value: "granularity" },
  { name: "Impressions", value: "impressions" },
  { name: "Is Finalized", value: "isFinalized" },
  { name: "Likes", value: "likes" },
  { name: "Organization ID", value: "organizationId" },
  { name: "Platform", value: "platform" },
  { name: "Platform Post ID", value: "platformPostId" },
  { name: "Post ID", value: "postId" },
  { name: "Profile ID", value: "profileId" },
  { name: "Quotes", value: "quotes" },
  { name: "Reach", value: "reach" },
  { name: "Saves", value: "saves" },
  { name: "Scope", value: "scope" },
  { name: "Shares", value: "shares" },
  { name: "Snapshot Date", value: "snapshotDate" },
  { name: "Synced At", value: "syncedAt" },
  { name: "Views", value: "views" },
  { name: "Watch Time (Ms)", value: "watchTimeMs" },
];

const AD_METRIC_SIMPLIFIED_FIELDS = [
  "campaignId",
  "adAccountId",
  "network",
  "day",
  "currency",
  "spendMinorUnits",
  "impressions",
  "clicks",
  "conversions",
  "roas",
];

const AD_METRIC_FIELD_OPTIONS: INodePropertyOptions[] = [
  { name: "Ad Account ID", value: "adAccountId" },
  { name: "Ad ID", value: "adId" },
  { name: "Ad Set ID", value: "adSetId" },
  { name: "Attribution Window", value: "attributionWindow" },
  { name: "Campaign ID", value: "campaignId" },
  { name: "Clicks", value: "clicks" },
  { name: "Conversion Action", value: "conversionAction" },
  {
    name: "Conversion Value (Minor Units)",
    value: "conversionValueMinorUnits",
  },
  { name: "Conversions", value: "conversions" },
  { name: "CPC (Minor Units)", value: "cpcMinorUnits" },
  { name: "CPM (Minor Units)", value: "cpmMinorUnits" },
  { name: "CTR", value: "ctr" },
  { name: "Currency", value: "currency" },
  { name: "Day", value: "day" },
  { name: "Delta Sequence", value: "deltaSeq" },
  { name: "Impressions", value: "impressions" },
  { name: "Is Finalized", value: "isFinalized" },
  { name: "Linked Post ID", value: "linkedPostId" },
  { name: "Native Boost Post Reference", value: "nativeBoostPostRef" },
  { name: "Network", value: "network" },
  { name: "Organization ID", value: "organizationId" },
  { name: "Profile ID", value: "profileId" },
  { name: "Reach", value: "reach" },
  { name: "ROAS", value: "roas" },
  { name: "Scope", value: "scope" },
  { name: "Spend (Minor Units)", value: "spendMinorUnits" },
  { name: "Synced At", value: "syncedAt" },
];

const analyticsOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  default: "getPostMetrics",
  displayOptions: {
    show: {
      resource: ["analytics"],
    },
  },
  options: [
    {
      action: "Get many account metrics",
      description: "Retrieve many organic account analytics records",
      name: "Get Account Metrics",
      value: "getAccountMetrics",
    },
    {
      action: "Get many ad metrics",
      description: "Retrieve many paid ad analytics records",
      name: "Get Ad Metrics",
      value: "getAdMetrics",
    },
    {
      action: "Get analytics delta",
      description:
        "Retrieve incremental organic and paid analytics updates since a sequence cursor",
      name: "Get Delta",
      value: "getDelta",
    },
    {
      action: "Get many post metrics",
      description: "Retrieve many organic post analytics records",
      name: "Get Post Metrics",
      value: "getPostMetrics",
    },
    {
      action: "Get workspace analytics summary",
      description:
        "Retrieve the organic or combined organic and paid workspace analytics view",
      name: "Get Workspace Summary",
      value: "getWorkspaceSummary",
    },
  ],
};

const analyticsFields: INodeProperties[] = [
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getAccountMetrics", "getAdMetrics", "getPostMetrics"],
        resource: ["analytics"],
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
        operation: ["getAccountMetrics", "getAdMetrics", "getPostMetrics"],
        resource: ["analytics"],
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
    description: "Choose how many fields to return for each analytics record",
    displayOptions: {
      show: {
        operation: ["getAccountMetrics", "getAdMetrics", "getPostMetrics"],
        resource: ["analytics"],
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
    description: "Fields to include alongside the connection ID",
    displayOptions: {
      show: {
        operation: ["getAccountMetrics"],
        outputMode: ["selectedFields"],
        resource: ["analytics"],
      },
    },
    options: ACCOUNT_METRIC_FIELD_OPTIONS,
  },
  {
    displayName: "Fields",
    name: "selectedFields",
    type: "multiOptions",
    default: [],
    description: "Fields to include alongside the post identifier",
    displayOptions: {
      show: {
        operation: ["getPostMetrics"],
        outputMode: ["selectedFields"],
        resource: ["analytics"],
      },
    },
    options: POST_METRIC_FIELD_OPTIONS,
  },
  {
    displayName: "Fields",
    name: "selectedFields",
    type: "multiOptions",
    default: [],
    description: "Fields to include alongside the campaign ID",
    displayOptions: {
      show: {
        operation: ["getAdMetrics"],
        outputMode: ["selectedFields"],
        resource: ["analytics"],
      },
    },
    options: AD_METRIC_FIELD_OPTIONS,
  },
  {
    displayName: "Filters",
    name: "filters",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["getAccountMetrics", "getPostMetrics"],
        resource: ["analytics"],
      },
    },
    options: [
      {
        displayName: "Connection ID",
        name: "connectionId",
        type: "string",
        default: "",
        description: "Filter analytics records by social connection ID",
      },
      {
        displayName: "Platform",
        name: "platform",
        type: "options",
        default: "bluesky",
        description: "Filter analytics records by social platform",
        options: PLATFORM_OPTIONS,
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Filter analytics records by profile ID",
      },
    ],
    placeholder: "Add Filter",
  },
  {
    displayName: "Filters",
    name: "filters",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["getAdMetrics"],
        resource: ["analytics"],
      },
    },
    options: [
      {
        displayName: "Ad Account ID",
        name: "adAccountId",
        type: "string",
        default: "",
        description: "Filter paid ad analytics records by ad account ID",
      },
      {
        displayName: "Network",
        name: "network",
        type: "options",
        default: "meta",
        description: "Filter paid ad analytics records by ad network",
        options: AD_NETWORK_OPTIONS,
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Filter paid ad analytics records by profile ID",
      },
    ],
    placeholder: "Add Filter",
  },
  {
    displayName: "Filters",
    name: "filters",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["getDelta"],
        resource: ["analytics"],
      },
    },
    options: [
      {
        displayName: "Ad Account ID",
        name: "adAccountId",
        type: "string",
        default: "",
        description: "Filter delta updates by ad account ID",
      },
      {
        displayName: "Connection ID",
        name: "connectionId",
        type: "string",
        default: "",
        description: "Filter delta updates by social connection ID",
      },
      {
        displayName: "Limit",
        name: "limit",
        type: "number",
        default: 50,
        description: "Max number of results to return",
        typeOptions: {
          maxValue: 200,
          minValue: 1,
        },
      },
      {
        displayName: "Profile ID",
        name: "profileId",
        type: "string",
        default: "",
        description: "Filter delta updates by profile ID",
      },
      {
        displayName: "Since",
        name: "since",
        type: "string",
        default: "",
        description:
          "Non-negative integer sequence cursor from the previous delta response (use 0 to start from the beginning)",
        placeholder: "e.g. 0",
      },
    ],
    placeholder: "Add Filter",
  },
  {
    displayName: "Scope",
    name: "scope",
    type: "options",
    default: "organic",
    description:
      "Whether to fetch organic metrics only (workspace:read) or both organic and paid metrics (workspace:read and ads:read)",
    displayOptions: {
      show: {
        operation: ["getWorkspaceSummary"],
        resource: ["analytics"],
      },
    },
    options: [
      {
        description:
          "Read organic post and paid campaign analytics (requires workspace:read and ads:read)",
        name: "Organic and Paid",
        value: "organicAndPaid",
      },
      {
        description:
          "Read organic post analytics only (requires workspace:read)",
        name: "Organic Only",
        value: "organic",
      },
    ],
  },
];

const readFiltersObject = (
  ctx: IExecuteFunctions,
  itemIndex: number
): IDataObject => {
  const raw = ctx.getNodeParameter("filters", itemIndex, {});

  return isRecord(raw) ? asDataObject(raw) : {};
};

const addOptionalTextParam = (
  target: IDataObject,
  key: string,
  value: IDataObject[string]
): void => {
  const text = asText(value);

  if (text !== undefined) {
    target[key] = text;
  }
};

interface PaginationParams {
  limit: number;
  returnAll: boolean;
}

const readPaginationParams = (
  ctx: IExecuteFunctions,
  itemIndex: number
): PaginationParams => {
  const returnAll =
    asBoolean(ctx.getNodeParameter("returnAll", itemIndex, false)) ?? false;

  const limit = returnAll
    ? 50
    : (asNumber(ctx.getNodeParameter("limit", itemIndex, 50)) ?? 50);

  return { limit, returnAll };
};

const executeGetOrganicPaginated = async (
  ctx: IExecuteFunctions,
  path: "/v1/analytics/accounts" | "/v1/analytics/posts",
  itemIndex: number
): Promise<IDataObject[]> => {
  const { limit, returnAll } = readPaginationParams(ctx, itemIndex);

  const outputMode = readOutputMode(
    ctx.getNodeParameter("outputMode", itemIndex, "simplified")
  );

  const selectedFields =
    outputMode === "selectedFields"
      ? asStringArray(ctx.getNodeParameter("selectedFields", itemIndex, []))
      : [];

  const filters = readFiltersObject(ctx, itemIndex);
  const qs: IDataObject = {};

  addOptionalTextParam(qs, "connectionId", filters.connectionId);
  addOptionalTextParam(qs, "platform", filters.platform);
  addOptionalTextParam(qs, "profileId", filters.profileId);

  const result = await pealPaginateRest(ctx, {
    itemIndex,
    limit,
    path,
    qs,
    returnAll,
  });

  if (result.backfillPending !== undefined) {
    return [result.backfillPending];
  }

  const simplifiedFields =
    path === "/v1/analytics/accounts"
      ? ACCOUNT_METRIC_SIMPLIFIED_FIELDS
      : POST_METRIC_SIMPLIFIED_FIELDS;

  const idField =
    path === "/v1/analytics/accounts" ? "connectionId" : "platformPostId";

  return result.items.map((item) =>
    formatOutputRecord(
      item,
      outputMode,
      simplifiedFields,
      selectedFields,
      idField
    )
  );
};

const executeGetAdMetrics = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject[]> => {
  const { limit, returnAll } = readPaginationParams(ctx, itemIndex);

  const outputMode = readOutputMode(
    ctx.getNodeParameter("outputMode", itemIndex, "simplified")
  );

  const selectedFields =
    outputMode === "selectedFields"
      ? asStringArray(ctx.getNodeParameter("selectedFields", itemIndex, []))
      : [];

  const filters = readFiltersObject(ctx, itemIndex);
  const qs: IDataObject = {};

  addOptionalTextParam(qs, "adAccountId", filters.adAccountId);
  addOptionalTextParam(qs, "network", filters.network);
  addOptionalTextParam(qs, "profileId", filters.profileId);

  const result = await pealPaginateRest(ctx, {
    itemIndex,
    limit,
    path: "/v1/analytics/ads",
    qs,
    returnAll,
  });

  return result.items.map((item) =>
    formatOutputRecord(
      item,
      outputMode,
      AD_METRIC_SIMPLIFIED_FIELDS,
      selectedFields,
      "campaignId"
    )
  );
};

const executeGetDelta = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const filters = readFiltersObject(ctx, itemIndex);
  const qs: IDataObject = {};

  addOptionalTextParam(qs, "adAccountId", filters.adAccountId);
  addOptionalTextParam(qs, "connectionId", filters.connectionId);
  addOptionalTextParam(qs, "profileId", filters.profileId);

  const since = asTextOrNumber(filters.since);

  if (since !== undefined) {
    if (!/^\d+$/u.test(since)) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid 'Since' cursor value",
        "Provide a non-negative integer sequence cursor (for example '0' or the previous 'nextCursor'), not a timestamp",
        itemIndex
      );
    }

    qs.since = since;
  }

  const limit = asNumber(filters.limit);

  if (limit !== undefined) {
    qs.limit = Math.max(1, Math.min(200, Math.trunc(limit)));
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path: "/v1/analytics/delta",
    qs,
  });

  return asDataObject(unwrapData(response));
};

const executeGetWorkspaceSummary = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const scope =
    asText(ctx.getNodeParameter("scope", itemIndex, "organic")) ?? "organic";

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  if (scope === "organicAndPaid") {
    const view = await pealView(
      ctx,
      "WorkspaceAnalytics",
      workspaceId,
      undefined,
      itemIndex
    );

    return {
      organicPosts: recordMapToList(view?.organicPosts, "metricKey"),
      paidCampaigns: recordMapToList(view?.paidCampaigns, "campaignId"),
    };
  }

  const view = await pealView(
    ctx,
    "WorkspaceOrganicAnalytics",
    workspaceId,
    undefined,
    itemIndex
  );

  return {
    organicPosts: recordMapToList(view?.organicPosts, "metricKey"),
  };
};

export const analyticsResource: ResourceActionModule = {
  description: [analyticsOperations, ...analyticsFields],
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "getAccountMetrics": {
        return await executeGetOrganicPaginated(
          ctx,
          "/v1/analytics/accounts",
          itemIndex
        );
      }

      case "getAdMetrics": {
        return await executeGetAdMetrics(ctx, itemIndex);
      }

      case "getDelta": {
        return await executeGetDelta(ctx, itemIndex);
      }

      case "getPostMetrics": {
        return await executeGetOrganicPaginated(
          ctx,
          "/v1/analytics/posts",
          itemIndex
        );
      }

      case "getWorkspaceSummary": {
        return await executeGetWorkspaceSummary(ctx, itemIndex, cache);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported analytics operation '${operation}'`,
          "Select a supported operation from the Operation dropdown",
          itemIndex
        );
      }
    }
  },
};
