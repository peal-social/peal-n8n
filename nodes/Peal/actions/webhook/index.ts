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
  isRecord,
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

const WEBHOOK_SIMPLIFIED_FIELDS = ["endpointId", "url", "events"] as const;

const webhookOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  default: "getMany",
  displayOptions: {
    show: {
      resource: ["webhook"],
    },
  },
  options: [
    {
      action: "Get many webhook endpoints",
      description:
        "Retrieve many webhook endpoints from the workspace (requires owner role and workspace:write)",
      name: "Get Many",
      value: "getMany",
    },
    {
      action: "Replay failed webhook delivery",
      description: "Queue a failed webhook delivery for replay",
      name: "Replay Delivery",
      value: "replayDelivery",
    },
    {
      action: "Send test webhook event",
      description:
        "Send a synthetic test webhook event to a registered endpoint",
      name: "Send Test Event",
      value: "sendTest",
    },
  ],
};

const webhookFields: INodeProperties[] = [
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["webhook"],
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
        resource: ["webhook"],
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
    description: "Control which fields are returned for each webhook endpoint",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["webhook"],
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
    description: "Fields to include alongside the endpoint ID",
    displayOptions: {
      show: {
        operation: ["getMany"],
        outputMode: ["selectedFields"],
        resource: ["webhook"],
      },
    },
    options: [
      { name: "Created At", value: "createdAt" },
      { name: "Events", value: "events" },
      { name: "URL", value: "url" },
    ],
  },
  {
    displayName: "Webhook Endpoint",
    name: "endpointId",
    type: "resourceLocator",
    default: { mode: "list", value: "" },
    description: "Registered Peal webhook endpoint",
    displayOptions: {
      show: {
        operation: ["replayDelivery", "sendTest"],
        resource: ["webhook"],
      },
    },
    modes: [
      {
        displayName: "From List",
        name: "list",
        type: "list",
        typeOptions: {
          searchable: true,
          searchListMethod: "searchWebhookEndpoints",
        },
      },
      {
        displayName: "By ID",
        name: "id",
        placeholder: "e.g. whe_...",
        type: "string",
      },
    ],
    required: true,
  },
  {
    displayName: "Delivery ID",
    name: "deliveryId",
    type: "string",
    default: "",
    description: "ID of the failed webhook delivery to replay",
    displayOptions: {
      show: {
        operation: ["replayDelivery"],
        resource: ["webhook"],
      },
    },
    placeholder: "e.g. whd_...",
    required: true,
  },
  {
    displayName: "Additional Fields",
    name: "additionalFields",
    type: "collection",
    default: {},
    displayOptions: {
      show: {
        operation: ["sendTest"],
        resource: ["webhook"],
      },
    },
    options: [
      {
        displayName: "Event Type",
        name: "eventType",
        type: "string",
        default: "post.published",
        description: "Webhook event type to send in the test delivery",
      },
    ],
    placeholder: "Add Field",
  },
];

const readRequiredEndpointId = (
  ctx: IExecuteFunctions,
  itemIndex: number
): string => {
  const endpointId = readResourceLocatorValue(
    ctx.getNodeParameter("endpointId", itemIndex)
  );

  if (endpointId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Webhook Endpoint ID is required",
      "Select a webhook endpoint from the list or provide an Endpoint ID",
      itemIndex
    );
  }

  return endpointId;
};

const executeGetMany = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject[]> => {
  const returnAll =
    asBoolean(ctx.getNodeParameter("returnAll", itemIndex, false)) ?? false;

  const limit = returnAll
    ? 50
    : (asNumber(ctx.getNodeParameter("limit", itemIndex, 50)) ?? 50);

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
    "WorkspaceWebhooks",
    workspaceId,
    undefined,
    itemIndex
  );

  const endpoints = recordMapToList(view?.endpoints, "endpointId");
  const limited = applyClientLimit(endpoints, returnAll, limit);

  return limited.map((endpoint) =>
    formatOutputRecord(
      endpoint,
      outputMode,
      WEBHOOK_SIMPLIFIED_FIELDS,
      selectedFields,
      "endpointId"
    )
  );
};

const executeReplayDelivery = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const endpointId = readRequiredEndpointId(ctx, itemIndex);
  const deliveryId = asText(ctx.getNodeParameter("deliveryId", itemIndex));

  if (deliveryId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Delivery ID is required",
      "Provide the ID of the failed webhook delivery to replay",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "POST",
    path: `/v1/webhooks/endpoints/${encodeURIComponent(endpointId)}/deliveries/${encodeURIComponent(deliveryId)}/replay`,
  });

  return asDataObject(unwrapData(response));
};

const executeSendTest = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const endpointId = readRequiredEndpointId(ctx, itemIndex);
  const rawAdditional = ctx.getNodeParameter("additionalFields", itemIndex, {});

  const additionalFields = isRecord(rawAdditional)
    ? asDataObject(rawAdditional)
    : {};

  const eventType = asText(additionalFields.eventType);
  const body: IDataObject = eventType === undefined ? {} : { eventType };

  const response = await pealRequest(ctx, {
    body,
    itemIndex,
    method: "POST",
    path: `/v1/webhooks/endpoints/${encodeURIComponent(endpointId)}/test`,
  });

  return asDataObject(unwrapData(response));
};

export const webhookResource: ResourceActionModule = {
  description: [webhookOperations, ...webhookFields],
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "getMany": {
        return await executeGetMany(ctx, itemIndex, cache);
      }

      case "replayDelivery": {
        return await executeReplayDelivery(ctx, itemIndex);
      }

      case "sendTest": {
        return await executeSendTest(ctx, itemIndex);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported webhook operation '${operation}'`,
          "Select a supported operation from the Operation dropdown",
          itemIndex
        );
      }
    }
  },
};
