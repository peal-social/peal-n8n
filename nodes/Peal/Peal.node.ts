import type {
  IExecuteFunctions,
  IHttpRequestOptions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from "n8n-workflow";
import {
  NodeApiError,
  NodeConnectionTypes,
  NodeOperationError,
} from "n8n-workflow";

import {
  asDataObject,
  asJsonObject,
  asText,
  normalizeServer,
} from "./transport/parse.js";

const executeItem = async (
  ctx: IExecuteFunctions,
  credentialName: "pealApi" | "pealOAuth2Api",
  baseUrl: string,
  itemIndex: number
): Promise<INodeExecutionData[]> => {
  try {
    const resource = ctx.getNodeParameter("resource", itemIndex);
    const operation = ctx.getNodeParameter("operation", itemIndex);

    if (resource !== "workspace") {
      throw new NodeOperationError(
        ctx.getNode(),
        `Unsupported resource '${resource}'`,
        { itemIndex }
      );
    }

    const endpoint =
      operation === "getCapabilities" ? "/v1/capabilities" : "/v1/usage";

    const requestOptions: IHttpRequestOptions = {
      headers: {
        Accept: "application/json",
      },
      json: true,
      method: "GET",
      url: `${baseUrl}${endpoint}`,
    };

    const response: unknown =
      await ctx.helpers.httpRequestWithAuthentication.call(
        ctx,
        credentialName,
        requestOptions
      );

    return ctx.helpers.constructExecutionMetaData(
      ctx.helpers.returnJsonArray(asDataObject(response)),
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

    throw new NodeApiError(ctx.getNode(), asJsonObject(error), { itemIndex });
  }
};

const runSequential = async (
  ctx: IExecuteFunctions,
  credentialName: "pealApi" | "pealOAuth2Api",
  baseUrl: string,
  total: number,
  index: number,
  acc: INodeExecutionData[]
): Promise<INodeExecutionData[]> => {
  if (index >= total) {
    return acc;
  }

  const chunk = await executeItem(ctx, credentialName, baseUrl, index);

  acc.push(...chunk);

  return await runSequential(
    ctx,
    credentialName,
    baseUrl,
    total,
    index + 1,
    acc
  );
};

export class Peal implements INodeType {
  description: INodeTypeDescription = {
    credentials: [
      {
        displayOptions: {
          show: {
            authentication: ["pealApi"],
          },
        },
        name: "pealApi",
        required: true,
      },
      {
        displayOptions: {
          show: {
            authentication: ["pealOAuth2Api"],
          },
        },
        name: "pealOAuth2Api",
        required: true,
      },
    ],
    defaults: {
      name: "Peal",
    },
    description:
      "Schedule and publish social media posts, manage media, profiles, queues, reviews, analytics, and ads Change Sheets with Peal",
    displayName: "Peal",
    group: ["output"],
    icon: {
      dark: "file:../../icons/peal.dark.svg",
      light: "file:../../icons/peal.svg",
    },
    inputs: [NodeConnectionTypes.Main],
    name: "peal",
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName: "Authentication",
        name: "authentication",
        type: "options",
        default: "pealApi",
        options: [
          {
            name: "API Key",
            value: "pealApi",
          },
          {
            name: "OAuth2",
            value: "pealOAuth2Api",
          },
        ],
      },
      {
        displayName: "Resource",
        name: "resource",
        type: "options",
        noDataExpression: true,
        default: "workspace",
        options: [
          {
            name: "Workspace",
            value: "workspace",
          },
        ],
      },
      {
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
            action: "Get capabilities",
            description:
              "Retrieve live Peal platform versions and capabilities",
            name: "Get Capabilities",
            value: "getCapabilities",
          },
          {
            action: "Get usage",
            description: "Retrieve workspace usage summary and ID",
            name: "Get Usage",
            value: "getUsage",
          },
        ],
      },
    ],
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    usableAsTool: true,
    version: 1,
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    const items = this.getInputData();
    const authType = asText(this.getNodeParameter("authentication", 0));

    const credentialName =
      authType === "pealOAuth2Api" ? "pealOAuth2Api" : "pealApi";

    const credentials = await this.getCredentials(credentialName);
    const baseUrl = normalizeServer(credentials.server);

    const returnData = await runSequential(
      this,
      credentialName,
      baseUrl,
      items.length,
      0,
      []
    );

    return [returnData];
  }
}
