import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import { formatOutputRecord, readOutputMode } from "../../transport/output.js";
import {
  asBoolean,
  asDataObject,
  asNumber,
  asStringArray,
  asText,
  isRecord,
  parseJsonObjectInput,
  readResourceLocatorValue,
  unwrapData,
} from "../../transport/parse.js";
import { pealPaginateRest, pealRequest } from "../../transport/peal-api.js";
import { isValidTimeZone } from "../../transport/time.js";
import type { ResourceActionModule } from "../types.js";

const PROFILE_SIMPLIFIED_FIELDS = [
  "id",
  "externalId",
  "displayName",
  "timeZone",
  "updatedAt",
] as const;

const parseMetadata = (
  ctx: IExecuteFunctions,
  rawMetadata: IDataObject[string],
  itemIndex: number
): IDataObject | undefined => {
  try {
    const parsed = parseJsonObjectInput(rawMetadata);

    return parsed === undefined ? undefined : asDataObject(parsed);
  } catch {
    throw toPealOperationError(
      ctx.getNode(),
      "Metadata must be a valid JSON object",
      "Provide a JSON object mapping string keys to string values",
      itemIndex
    );
  }
};

const profileOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  displayOptions: {
    show: {
      resource: ["profile"],
    },
  },
  options: [
    {
      action: "Create profile",
      description: "Create a multi-tenant customer profile in the workspace",
      name: "Create",
      value: "create",
    },
    {
      action: "Create or update profile",
      description:
        "Create a new record, or update the current one if it already exists (upsert)",
      name: "Create or Update",
      value: "upsert",
    },
    {
      action: "Get profile",
      description: "Retrieve a customer profile by ID",
      name: "Get",
      value: "get",
    },
    {
      action: "Get many profiles",
      description: "Retrieve many profiles from the workspace",
      name: "Get Many",
      value: "getMany",
    },
  ],
  default: "getMany",
};

const createAndUpsertSharedFields: INodeProperties[] = [
  {
    displayName: "External ID",
    name: "externalId",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. cust_42",
    description: "Your unique customer identifier for this profile",
    displayOptions: {
      show: {
        operation: ["create", "upsert"],
        resource: ["profile"],
      },
    },
  },
  {
    displayName: "Display Name",
    name: "displayName",
    type: "string",
    required: true,
    default: "",
    placeholder: "e.g. Northstar Co",
    description: "Human-readable name for the customer profile",
    displayOptions: {
      show: {
        operation: ["create", "upsert"],
        resource: ["profile"],
      },
    },
  },
];

const createAdditionalFields: INodeProperties = {
  displayName: "Additional Fields",
  name: "additionalFields",
  type: "collection",
  placeholder: "Add Field",
  default: {},
  displayOptions: {
    show: {
      operation: ["create"],
      resource: ["profile"],
    },
  },
  options: [
    {
      displayName: "Idempotency Key",
      name: "idempotencyKey",
      type: "string",
      default: "",
      description:
        "Optional key sent in the Idempotency-Key header to make retries safe",
    },
    {
      displayName: "Metadata",
      name: "metadata",
      type: "json",
      default: "{}",
      description: "JSON object of custom string key-value labels (up to 50)",
    },
    {
      displayName: "Time Zone",
      name: "timeZone",
      type: "string",
      default: "",
      placeholder: "e.g. America/New_York",
      description: "IANA time zone identifier for the profile",
    },
  ],
};

const upsertAdditionalFields: INodeProperties = {
  displayName: "Additional Fields",
  name: "additionalFields",
  type: "collection",
  placeholder: "Add Field",
  default: {},
  displayOptions: {
    show: {
      operation: ["upsert"],
      resource: ["profile"],
    },
  },
  options: [
    {
      displayName: "Metadata",
      name: "metadata",
      type: "json",
      default: "{}",
      description: "JSON object of custom string key-value labels (up to 50)",
    },
    {
      displayName: "Time Zone",
      name: "timeZone",
      type: "string",
      default: "",
      placeholder: "e.g. America/New_York",
      description: "IANA time zone identifier for the profile",
    },
  ],
};

const getProfileFields: INodeProperties[] = [
  {
    displayName: "Profile",
    name: "profileId",
    type: "resourceLocator",
    required: true,
    default: { mode: "list", value: "" },
    description: "Customer profile to retrieve",
    displayOptions: {
      show: {
        operation: ["get"],
        resource: ["profile"],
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
];

const getManyProfileFields: INodeProperties[] = [
  {
    displayName: "Return All",
    name: "returnAll",
    type: "boolean",
    default: false,
    description: "Whether to return all results or only up to a given limit",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["profile"],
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
        resource: ["profile"],
        returnAll: [false],
      },
    },
  },
  {
    displayName: "Output",
    name: "outputMode",
    type: "options",
    default: "simplified",
    description: "How much data to include for each returned profile",
    displayOptions: {
      show: {
        operation: ["getMany"],
        resource: ["profile"],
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
    default: ["displayName", "externalId", "timeZone"],
    description: "Fields to include alongside the profile ID",
    displayOptions: {
      show: {
        operation: ["getMany"],
        outputMode: ["selectedFields"],
        resource: ["profile"],
      },
    },
    options: [
      { name: "Created At", value: "createdAt" },
      { name: "Display Name", value: "displayName" },
      { name: "External ID", value: "externalId" },
      { name: "Metadata", value: "metadata" },
      { name: "Organization ID", value: "organizationId" },
      { name: "Time Zone", value: "timeZone" },
      { name: "Updated At", value: "updatedAt" },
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
        resource: ["profile"],
      },
    },
    options: [
      {
        displayName: "External ID",
        name: "externalId",
        type: "string",
        default: "",
        description: "Filter profiles by your external customer ID",
      },
    ],
  },
];

const executeCreateProfile = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const externalId = asText(ctx.getNodeParameter("externalId", itemIndex));
  const displayName = asText(ctx.getNodeParameter("displayName", itemIndex));

  if (externalId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "External ID is required",
      "Provide your unique customer identifier for this profile",
      itemIndex
    );
  }

  if (displayName === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Display Name is required",
      "Provide a display name for this profile",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const body: IDataObject = {
    displayName,
    externalId,
  };

  if ("metadata" in additional) {
    const metadata = parseMetadata(ctx, additional.metadata, itemIndex);

    if (metadata !== undefined) {
      body.metadata = metadata;
    }
  }

  const timeZone = asText(additional.timeZone);

  if (timeZone !== undefined) {
    if (!isValidTimeZone(timeZone)) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid Time Zone value",
        "Provide a valid IANA time zone in 'Time Zone' such as UTC or America/New_York",
        itemIndex
      );
    }

    body.timeZone = timeZone;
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
    path: "/v1/profiles",
  });

  return asDataObject(unwrapData(response));
};

const executeUpsertProfile = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const externalId = asText(ctx.getNodeParameter("externalId", itemIndex));
  const displayName = asText(ctx.getNodeParameter("displayName", itemIndex));

  if (externalId === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "External ID is required",
      "Provide your unique customer identifier for this profile",
      itemIndex
    );
  }

  if (displayName === undefined) {
    throw toPealOperationError(
      ctx.getNode(),
      "Display Name is required",
      "Provide a display name for this profile",
      itemIndex
    );
  }

  const additional = asDataObject(
    ctx.getNodeParameter("additionalFields", itemIndex, {})
  );

  const body: IDataObject = {
    displayName,
  };

  if ("metadata" in additional) {
    const metadata = parseMetadata(ctx, additional.metadata, itemIndex);

    if (metadata !== undefined) {
      body.metadata = metadata;
    }
  }

  const timeZone = asText(additional.timeZone);

  if (timeZone !== undefined) {
    if (!isValidTimeZone(timeZone)) {
      throw toPealOperationError(
        ctx.getNode(),
        "Invalid Time Zone value",
        "Provide a valid IANA time zone in 'Time Zone' such as UTC or America/New_York",
        itemIndex
      );
    }

    body.timeZone = timeZone;
  }

  const response = await pealRequest(ctx, {
    body,
    itemIndex,
    method: "PUT",
    path: `/v1/profiles/by-external/${encodeURIComponent(externalId)}`,
  });

  const profile = asDataObject(unwrapData(response));
  const created = isRecord(response) ? asBoolean(response.created) : undefined;

  return created === undefined ? profile : { ...profile, created };
};

const executeGetProfile = async (
  ctx: IExecuteFunctions,
  itemIndex: number
): Promise<IDataObject> => {
  const profileId = readResourceLocatorValue(
    ctx.getNodeParameter("profileId", itemIndex)
  );

  if (profileId.length === 0) {
    throw toPealOperationError(
      ctx.getNode(),
      "Profile ID is required",
      "Select a profile or provide a valid Profile ID",
      itemIndex
    );
  }

  const response = await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path: `/v1/profiles/${encodeURIComponent(profileId)}`,
  });

  return asDataObject(unwrapData(response));
};

const executeGetManyProfiles = async (
  ctx: IExecuteFunctions,
  itemIndex: number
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
  const externalId = asText(filters.externalId);
  const qs: IDataObject = externalId === undefined ? {} : { externalId };

  const page = await pealPaginateRest(ctx, {
    itemIndex,
    limit,
    path: "/v1/profiles",
    qs,
    returnAll,
  });

  return page.items.map((entry) =>
    formatOutputRecord(
      entry,
      outputMode,
      PROFILE_SIMPLIFIED_FIELDS,
      selectedFields,
      "id"
    )
  );
};

export const profileResource: ResourceActionModule = {
  description: [
    profileOperations,
    ...createAndUpsertSharedFields,
    createAdditionalFields,
    upsertAdditionalFields,
    ...getProfileFields,
    ...getManyProfileFields,
  ],
  execute: async (ctx, operation, itemIndex) => {
    if (operation === "create") {
      return await executeCreateProfile(ctx, itemIndex);
    }

    if (operation === "upsert") {
      return await executeUpsertProfile(ctx, itemIndex);
    }

    if (operation === "get") {
      return await executeGetProfile(ctx, itemIndex);
    }

    if (operation === "getMany") {
      return await executeGetManyProfiles(ctx, itemIndex);
    }

    throw toPealOperationError(
      ctx.getNode(),
      `Unsupported profile operation '${operation}'`,
      "Select a supported Profile operation from the Operation dropdown",
      itemIndex
    );
  },
};
