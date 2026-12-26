import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
  INodePropertyOptions,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import {
  asBoolean,
  asDataObject,
  asNumber,
  asText,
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
        "Retrieve incremental organic and paid analytics updates since a cursor or timestamp",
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

  return result.items;
};

const executeGetAdMetrics = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject[]> => {
  const { limit, returnAll } = readPaginationParams(ctx, itemIndex);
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

  return result.items;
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
  addOptionalTextParam(qs, "since", filters.since);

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
