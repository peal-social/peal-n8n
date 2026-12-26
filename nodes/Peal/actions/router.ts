import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeProperties,
} from "n8n-workflow";
import { NodeApiError, NodeOperationError } from "n8n-workflow";

import { toPealApiError, toPealOperationError } from "../transport/errors.js";
import type { PealExecutionCache } from "../transport/peal-api.js";
import { adResource } from "./ad/index.js";
import { analyticsResource } from "./analytics/index.js";
import { connectionResource } from "./connection/index.js";
import { mediaResource } from "./media/index.js";
import { postResource } from "./post/index.js";
import { profileResource } from "./profile/index.js";
import { queueResource } from "./queue/index.js";
import { reviewResource } from "./review/index.js";
import type { ResourceActionModule } from "./types.js";
import { webhookResource } from "./webhook/index.js";
import { workspaceResource } from "./workspace/index.js";

export const PEAL_RESOURCES = new Map<string, ResourceActionModule>([
  ["ad", adResource],
  ["analytics", analyticsResource],
  ["connection", connectionResource],
  ["media", mediaResource],
  ["post", postResource],
  ["profile", profileResource],
  ["queue", queueResource],
  ["review", reviewResource],
  ["webhook", webhookResource],
  ["workspace", workspaceResource],
]);

export const ALL_RESOURCE_PROPERTIES: INodeProperties[] = [
  ...adResource.description,
  ...analyticsResource.description,
  ...connectionResource.description,
  ...mediaResource.description,
  ...postResource.description,
  ...profileResource.description,
  ...queueResource.description,
  ...reviewResource.description,
  ...webhookResource.description,
  ...workspaceResource.description,
];

const executeItem = async (
  ctx: IExecuteFunctions,
  itemIndex: number,
  cache: PealExecutionCache
): Promise<INodeExecutionData[]> => {
  try {
    const resource = ctx.getNodeParameter("resource", itemIndex);
    const operation = ctx.getNodeParameter("operation", itemIndex);
    const handler = PEAL_RESOURCES.get(resource);

    if (handler === undefined) {
      throw toPealOperationError(
        ctx.getNode(),
        `Unsupported resource '${resource}'`,
        "Select a supported Peal resource from the Resource dropdown",
        itemIndex
      );
    }

    const result = await handler.execute(ctx, operation, itemIndex, cache);
    const rows = Array.isArray(result) ? result : [result];

    return ctx.helpers.constructExecutionMetaData(
      ctx.helpers.returnJsonArray(rows),
      { itemData: { item: itemIndex } }
    );
  } catch (error) {
    if (ctx.continueOnFail()) {
      const message = error instanceof Error ? error.message : String(error);

      return ctx.helpers.constructExecutionMetaData(
        ctx.helpers.returnJsonArray({ error: message }),
        { itemData: { item: itemIndex } }
      );
    }

    if (error instanceof NodeOperationError) {
      throw new NodeOperationError(ctx.getNode(), error, { itemIndex });
    }

    if (error instanceof NodeApiError) {
      throw new NodeApiError(
        ctx.getNode(),
        { message: error.message },
        {
          description: error.description ?? undefined,
          httpCode: error.httpCode ?? undefined,
          itemIndex,
          message: error.message,
        }
      );
    }

    throw toPealApiError(ctx.getNode(), error, itemIndex);
  }
};

const runSequential = async (
  ctx: IExecuteFunctions,
  total: number,
  index: number,
  cache: PealExecutionCache,
  acc: INodeExecutionData[]
): Promise<INodeExecutionData[]> => {
  if (index >= total) {
    return acc;
  }

  const chunk = await executeItem(ctx, index, cache);

  acc.push(...chunk);

  return await runSequential(ctx, total, index + 1, cache, acc);
};

export const executePealRouter = async (
  ctx: IExecuteFunctions
): Promise<INodeExecutionData[][]> => {
  const items = ctx.getInputData();
  const cache: PealExecutionCache = {};
  const returnData = await runSequential(ctx, items.length, 0, cache, []);

  return [returnData];
};
