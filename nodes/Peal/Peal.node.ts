import type {
  IExecuteFunctions,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
} from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";

import {
  ALL_RESOURCE_PROPERTIES,
  executePealRouter,
} from "./actions/router.js";
import {
  searchAdAccounts,
  searchChangeSheets,
  searchConnections,
  searchPosts,
  searchProfiles,
  searchReviewBatches,
  searchWebhookEndpoints,
} from "./methods/list-search.js";
import {
  getAdAccounts,
  getProfiles,
  getSocialAccounts,
} from "./methods/load-options.js";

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
        default: "post",
        options: [
          {
            name: "Ad",
            value: "ad",
          },
          {
            name: "Analytics",
            value: "analytics",
          },
          {
            name: "Connection",
            value: "connection",
          },
          {
            name: "Media",
            value: "media",
          },
          {
            name: "Post",
            value: "post",
          },
          {
            name: "Profile",
            value: "profile",
          },
          {
            name: "Queue",
            value: "queue",
          },
          {
            name: "Review",
            value: "review",
          },
          {
            name: "Webhook",
            value: "webhook",
          },
          {
            name: "Workspace",
            value: "workspace",
          },
        ],
      },
      ...ALL_RESOURCE_PROPERTIES,
    ],
    subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
    usableAsTool: true,
    version: 1,
  };

  methods = {
    listSearch: {
      searchAdAccounts,
      searchChangeSheets,
      searchConnections,
      searchPosts,
      searchProfiles,
      searchReviewBatches,
      searchWebhookEndpoints,
    },
    loadOptions: {
      getAdAccounts,
      getProfiles,
      getSocialAccounts,
    },
  };

  async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
    return await executePealRouter(this);
  }
}
