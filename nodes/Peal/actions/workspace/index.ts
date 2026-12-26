import type {
  IDataObject,
  IExecuteFunctions,
  INodeProperties,
} from "n8n-workflow";

import { toPealOperationError } from "../../transport/errors.js";
import {
  asDataObject,
  asRecordArray,
  asText,
  isRecord,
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

const workspaceOperations: INodeProperties = {
  displayName: "Operation",
  name: "operation",
  type: "options",
  noDataExpression: true,
  default: "getUsage",
  displayOptions: {
    show: {
      resource: ["workspace"],
    },
  },
  options: [
    {
      action: "Get workspace keys and apps",
      description:
        "Retrieve active API keys and OAuth applications in the workspace",
      name: "Get API Keys and OAuth Apps",
      value: "getKeys",
    },
    {
      action: "Get capabilities",
      description:
        "Retrieve live Peal social platform and ad network capabilities",
      name: "Get Capabilities",
      value: "getCapabilities",
    },
    {
      action: "Get workspace entitlements",
      description: "Retrieve workspace plan tier and billing entitlements",
      name: "Get Entitlements",
      value: "getEntitlements",
    },
    {
      action: "Get workspace members",
      description: "Retrieve workspace members and pending invitations",
      name: "Get Members",
      value: "getMembers",
    },
    {
      action: "Get workspace usage",
      description:
        "Retrieve workspace plan tier, connected account volume, and usage summary",
      name: "Get Usage",
      value: "getUsage",
    },
  ],
};

const normalizeWorkspaceMembers = (
  rawMembers: IDataObject[string]
): IDataObject[] => {
  if (Array.isArray(rawMembers)) {
    return asRecordArray(rawMembers).map((entry) => asDataObject(entry));
  }

  if (!isRecord(rawMembers)) {
    return [];
  }

  const out: IDataObject[] = [];

  for (const [userId, entry] of Object.entries(rawMembers)) {
    if (isRecord(entry)) {
      const item = asDataObject(entry);

      if (item.userId === undefined) {
        item.userId = userId;
      }

      out.push(item);
    } else {
      const role = asText(entry);

      if (role !== undefined) {
        out.push({ role, userId });
      }
    }
  }

  return out;
};

const executeGetRestResource = async (
  ctx: IExecuteFunctions,
  path: "/v1/capabilities" | "/v1/usage",
  itemIndex: number
): Promise<IDataObject> => {
  const response = await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path,
  });

  return asDataObject(unwrapData(response));
};

const executeGetEntitlements = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceEntitlements",
    workspaceId,
    undefined,
    itemIndex
  );

  return view ?? {};
};

const executeGetKeys = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceKeys",
    workspaceId,
    undefined,
    itemIndex
  );

  return {
    apiKeys: recordMapToList(view?.apiKeys, "keyId"),
    oauthClients: recordMapToList(view?.oauthClients, "consentId"),
  };
};

const executeGetMembers = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<IDataObject> => {
  const workspaceId = await discoverWorkspaceId(ctx, cache, itemIndex);

  const view = await pealView(
    ctx,
    "WorkspaceMembers",
    workspaceId,
    undefined,
    itemIndex
  );

  if (view === null) {
    return {
      invitations: [],
      members: [],
    };
  }

  return {
    ...view,
    invitations: recordMapToList(view.invitations, "invitationId"),
    members: normalizeWorkspaceMembers(view.members),
  };
};

export const workspaceResource: ResourceActionModule = {
  description: [workspaceOperations],
  execute: async (ctx, operation, itemIndex, cache) => {
    switch (operation) {
      case "getCapabilities": {
        return await executeGetRestResource(ctx, "/v1/capabilities", itemIndex);
      }

      case "getEntitlements": {
        return await executeGetEntitlements(ctx, itemIndex, cache);
      }

      case "getKeys": {
        return await executeGetKeys(ctx, itemIndex, cache);
      }

      case "getMembers": {
        return await executeGetMembers(ctx, itemIndex, cache);
      }

      case "getUsage": {
        return await executeGetRestResource(ctx, "/v1/usage", itemIndex);
      }

      default: {
        throw toPealOperationError(
          ctx.getNode(),
          `Unsupported workspace operation '${operation}'`,
          "Select a supported operation from the Operation dropdown",
          itemIndex
        );
      }
    }
  },
};
