import { createHash, randomUUID } from "node:crypto";

import type {
  IDataObject,
  IExecuteFunctions,
  IHttpRequestMethods,
  IHttpRequestOptions,
  ILoadOptionsFunctions,
} from "n8n-workflow";
import { NodeOperationError } from "n8n-workflow";

import {
  extractHttpStatus,
  toPealApiError,
  toPealOperationError,
} from "./errors.js";
import {
  asDataObject,
  asRecordArray,
  asText,
  isRecord,
  normalizeServer,
  readNextCursor,
  unwrapData,
} from "./parse.js";

export type PealCredentialName = "pealApi" | "pealOAuth2Api";

export type PealContext = IExecuteFunctions | ILoadOptionsFunctions;

export interface PealExecutionCache {
  workspaceId?: string;
}

export interface PealConnectionInfo {
  baseUrl: string;
  credentialName: PealCredentialName;
  workspaceIdOverride?: string;
}

export interface PealRequestOptions {
  body?: IDataObject;
  headers?: IDataObject;
  itemIndex?: number;
  method: IHttpRequestMethods;
  path: string;
  qs?: IDataObject;
  returnFullResponse?: boolean;
}

export interface PealCommandOptions {
  commandId?: string;
  consistency?: "eventual" | "strong";
  itemIndex?: number;
}

export interface PealPaginateOptions {
  itemIndex?: number;
  limit: number;
  path: string;
  qs?: IDataObject;
  returnAll: boolean;
}

export interface PealPaginatedResult {
  backfillPending?: IDataObject;
  items: IDataObject[];
}

export const generateOpaqueId = (prefix: string): string =>
  `${prefix}_${randomUUID().replaceAll("-", "")}`;

export const deriveOpaqueId = (
  prefix: string,
  commandId: string | undefined,
  salt: string
): string => {
  if (commandId === undefined) {
    return generateOpaqueId(prefix);
  }

  const digest = createHash("sha256")
    .update(`${prefix}:${commandId}:${salt}`)
    .digest("hex")
    .slice(0, 32);

  return `${prefix}_${digest}`;
};

export const resolveCredentialName = (ctx: PealContext): PealCredentialName => {
  try {
    const authParam = asText(ctx.getNodeParameter("authentication", 0));

    return authParam === "pealOAuth2Api" ? "pealOAuth2Api" : "pealApi";
  } catch {
    return "pealApi";
  }
};

export const getApiConnection = async (
  ctx: PealContext
): Promise<PealConnectionInfo> => {
  const credentialName = resolveCredentialName(ctx);
  const credentials = await ctx.getCredentials(credentialName);

  return {
    baseUrl: normalizeServer(credentials.server),
    credentialName,
    workspaceIdOverride: asText(credentials.workspaceId),
  };
};

export const pealRequest = async (
  ctx: PealContext,
  options: PealRequestOptions
): Promise<IDataObject | null> => {
  const { baseUrl, credentialName } = await getApiConnection(ctx);

  const headers: IDataObject = {
    Accept: "application/json",
    ...options.headers,
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const requestOptions: IHttpRequestOptions = {
    headers,
    json: true,
    method: options.method,
    returnFullResponse: options.returnFullResponse ?? false,
    url: `${baseUrl}${options.path}`,
  };

  if (options.body !== undefined) {
    requestOptions.body =
      Object.keys(options.body).length === 0 ? "{}" : options.body;
  }

  if (options.qs !== undefined && Object.keys(options.qs).length > 0) {
    requestOptions.qs = options.qs;
  }

  try {
    const response: unknown =
      await ctx.helpers.httpRequestWithAuthentication.call(
        ctx,
        credentialName,
        requestOptions
      );

    if (response === null || response === undefined) {
      return null;
    }

    return asDataObject(response);
  } catch (error) {
    throw toPealApiError(ctx.getNode(), error, options.itemIndex);
  }
};

export const discoverWorkspaceId = async (
  ctx: PealContext,
  cache?: PealExecutionCache,
  itemIndex?: number
): Promise<string> => {
  if (cache?.workspaceId !== undefined) {
    return cache.workspaceId;
  }

  const { workspaceIdOverride } = await getApiConnection(ctx);

  if (workspaceIdOverride !== undefined) {
    if (cache !== undefined) {
      cache.workspaceId = workspaceIdOverride;
    }

    return workspaceIdOverride;
  }

  try {
    const response = await pealRequest(ctx, {
      itemIndex,
      method: "GET",
      path: "/v1/usage",
    });

    const unwrapped = unwrapData(response);

    const workspaceId = isRecord(unwrapped)
      ? asText(unwrapped.workspaceId)
      : undefined;

    if (workspaceId === undefined) {
      throw toPealOperationError(
        ctx.getNode(),
        "Could not determine Workspace ID from Peal",
        "Set the optional Workspace ID field on your Peal credential or verify that your API Base URL points to Peal v2",
        itemIndex
      );
    }

    if (cache !== undefined) {
      cache.workspaceId = workspaceId;
    }

    return workspaceId;
  } catch (error) {
    const status = extractHttpStatus(error);

    if (status === 403) {
      throw toPealOperationError(
        ctx.getNode(),
        "Workspace ID auto-discovery requires workspace:read",
        "Grant workspace:read on this credential or enter your Workspace ID in the optional Workspace ID credential field",
        itemIndex
      );
    }

    if (error instanceof NodeOperationError) {
      throw new NodeOperationError(ctx.getNode(), error, { itemIndex });
    }

    throw toPealApiError(ctx.getNode(), error, itemIndex);
  }
};

export const pealCommand = async (
  ctx: PealContext,
  commandName: string,
  input: IDataObject,
  options: PealCommandOptions = {}
): Promise<IDataObject> => {
  const envelope: IDataObject = {
    commandId: asText(options.commandId) ?? generateOpaqueId("cmd"),
    input,
  };

  if (options.consistency !== undefined) {
    envelope.consistency = options.consistency;
  }

  const response = await pealRequest(ctx, {
    body: envelope,
    itemIndex: options.itemIndex,
    method: "POST",
    path: `/v1/${commandName}`,
  });

  return response ?? {};
};

export const pealView = async (
  ctx: PealContext,
  viewName: string,
  workspaceId: string,
  qs?: IDataObject,
  itemIndex?: number
): Promise<IDataObject | null> =>
  await pealRequest(ctx, {
    itemIndex,
    method: "GET",
    path: `/v1/${viewName}/${encodeURIComponent(workspaceId)}`,
    qs,
  });

const fetchPaginatedPage = async (
  ctx: PealContext,
  options: PealPaginateOptions,
  cursor: string | undefined,
  collected: IDataObject[]
): Promise<PealPaginatedResult> => {
  const remaining = options.returnAll ? 100 : options.limit - collected.length;

  if (!options.returnAll && remaining <= 0) {
    return { items: collected };
  }

  const pageSize = Math.max(1, Math.min(100, remaining));

  const qs: IDataObject = {
    ...options.qs,
    limit: pageSize,
  };

  if (cursor !== undefined) {
    qs.cursor = cursor;
  }

  const rawResponse = await pealRequest(ctx, {
    itemIndex: options.itemIndex,
    method: "GET",
    path: options.path,
    qs,
    returnFullResponse: true,
  });

  const statusCode = isRecord(rawResponse) ? rawResponse.statusCode : undefined;

  const body =
    isRecord(rawResponse) && "body" in rawResponse
      ? rawResponse.body
      : rawResponse;

  if (statusCode === 202 || (isRecord(body) && body.backfillPending === true)) {
    return {
      backfillPending: {
        ...asDataObject(body),
        backfillPending: true,
        statusCode: 202,
      },
      items: collected,
    };
  }

  const unwrapped = unwrapData(body);
  const pageItems = asRecordArray(unwrapped).map((item) => asDataObject(item));

  collected.push(...pageItems);

  const nextCursor = readNextCursor(body);

  if (nextCursor === undefined || pageItems.length === 0) {
    return {
      items: options.returnAll ? collected : collected.slice(0, options.limit),
    };
  }

  if (!options.returnAll && collected.length >= options.limit) {
    return { items: collected.slice(0, options.limit) };
  }

  return await fetchPaginatedPage(ctx, options, nextCursor, collected);
};

export const pealPaginateRest = async (
  ctx: PealContext,
  options: PealPaginateOptions
): Promise<PealPaginatedResult> =>
  await fetchPaginatedPage(ctx, options, undefined, []);
