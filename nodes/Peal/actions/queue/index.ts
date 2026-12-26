import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import {
  asDataObject,
  asNumber,
  asRecordArray,
  asText,
  isRecord,
} from "../../transport/parse.js";
import type { PealExecutionCache } from "../../transport/peal-api.js";
import {
  discoverWorkspaceId,
  pealCommand,
  pealView,
} from "../../transport/peal-api.js";
import { isValidTimeZone } from "../../transport/time.js";
import type { ResourceActionModule } from "../types.js";

const readConsistency = (
  value: string | undefined
): "eventual" | "strong" | undefined => {
  if (value === "eventual" || value === "strong") {
    return value;
  }

  return undefined;
};

const queueOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  displayOptions: {
    show: {
      resource: ["queue"],
    },
  },
  options: [
    {
      action: "Configure queue slots",
      description: "Replace the weekly posting queue slots for the workspace",
      name: "Configure Slots",
      value: "configureSlots",
    },
    {
      action: "Get queue slots",
      description:
        "Retrieve the configured weekly queue slots for the workspace",
      name: "Get Slots",
      value: "getSlots",
    },
  ],
  default: "getSlots",
};

const configureSlotsFields: INodeProperties[] = [
  {
    displayName: "Time Zone",
    name: "timeZone",
    type: "string",
    default: "",
    placeholder: "e.g. America/New_York",
    description:
      "IANA time zone for the queue schedule; defaults to the workflow time zone when empty",
    displayOptions: {
      show: {
        operation: ["configureSlots"],
        resource: ["queue"],
      },
    },
  },
  {
    displayName: "Slots",
    name: "slots",
    type: "fixedCollection",
    placeholder: "Add Slot",
    default: {},
    typeOptions: {
      multipleValues: true,
    },
    description:
      "Weekly posting slots to configure; replaces all existing queue slots",
    displayOptions: {
      show: {
        operation: ["configureSlots"],
        resource: ["queue"],
      },
    },
    options: [
      {
        displayName: "Slot",
        name: "slot",
        values: [
          {
            displayName: "Day of Week",
            name: "dayOfWeek",
            type: "options",
            default: 1,
            description: "Day of the week for this queue slot",
            options: [
              { name: "Friday", value: 5 },
              { name: "Monday", value: 1 },
              { name: "Saturday", value: 6 },
              { name: "Sunday", value: 0 },
              { name: "Thursday", value: 4 },
              { name: "Tuesday", value: 2 },
              { name: "Wednesday", value: 3 },
            ],
          },
          {
            displayName: "Hour",
            name: "hour",
            type: "number",
            default: 9,
            typeOptions: {
              maxValue: 23,
              minValue: 0,
            },
            description: "Hour of day in 24-hour format (0 to 23)",
          },
          {
            displayName: "Minute",
            name: "minute",
            type: "number",
            default: 0,
            typeOptions: {
              maxValue: 59,
              minValue: 0,
            },
            description: "Minute of the hour (0 to 59)",
          },
        ],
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
        operation: ["configureSlots"],
        resource: ["queue"],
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

const parseQueueSlots = (
  ctx: IExecuteFunctions,
  rawSlots: IDataObject,
  itemIndex: number
): IDataObject[] => {
  const entries = asRecordArray(rawSlots.slot);

  return entries.map((entry) => {
    const dayOfWeek = asNumber(entry.dayOfWeek);
    const hour = asNumber(entry.hour);
    const minute = asNumber(entry.minute);

    if (
      dayOfWeek === undefined ||
      !Number.isInteger(dayOfWeek) ||
      dayOfWeek < 0 ||
      dayOfWeek > 6
    ) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid day of week in queue slot",
        "Choose a day of week between 0 (Sunday) and 6 (Saturday)",
        itemIndex
      );
    }

    if (
      hour === undefined ||
      !Number.isInteger(hour) ||
      hour < 0 ||
      hour > 23
    ) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid hour in queue slot",
        "Provide an integer hour between 0 and 23",
        itemIndex
      );
    }

    if (
      minute === undefined ||
      !Number.isInteger(minute) ||
      minute < 0 ||
      minute > 59
    ) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid minute in queue slot",
        "Provide an integer minute between 0 and 59",
        itemIndex
      );
    }

    return {
      dayOfWeek,
      time: {
        hour,
        minute,
      },
    };
  });
};

const executeConfigureSlots = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const timeZone =
    asText(ctx.getNodeParameter("timeZone", itemIndex, "")) ??
    asText(ctx.getTimezone()) ??
    "UTC";

  if (!isValidTimeZone(timeZone)) {
    throw toPealOperationError(
      ctx.getNode(),
      "Invalid Time Zone value",
      "Provide a valid IANA time zone in 'Time Zone' such as UTC or America/New_York",
      itemIndex
    );
  }

  const rawSlots = asDataObject(ctx.getNodeParameter("slots", itemIndex, {}));
  const slots = parseQueueSlots(ctx, rawSlots, itemIndex);

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  return await pealCommand(
    ctx,
    "ConfigureQueueSlots",
    {
      slots,
      timeZone,
      workspaceId,
    },
    {
      commandId: asText(additional.commandId),
      consistency: readConsistency(asText(additional.consistency)),
      itemIndex,
    }
  );
};

const executeGetSlots = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceQueueSlots",
    workspaceId,
    undefined,
    itemIndex
  );

  if (view === null || !isRecord(view)) {
    return {
      slots: [],
      timeZone: null,
    };
  }

  return {
    slots: asRecordArray(view.slots).map((slot) => asDataObject(slot)),
    timeZone: asText(view.timeZone) ?? null,
  };
};

export const queueResource: ResourceActionModule = {
  description: [queueOperations, ...configureSlotsFields],
  execute: async (ctx, operation, itemIndex, cache) => {
    if (operation === "configureSlots") {
      return await executeConfigureSlots(ctx, itemIndex, cache);
    }

    if (operation === "getSlots") {
      return await executeGetSlots(ctx, itemIndex, cache);
    }

    throw toPealOperationError(
      ctx.getNode(),
      `Unsupported queue operation '${operation}'`,
      "Select a supported Queue operation from the Operation dropdown",
      itemIndex
    );
  },
};
