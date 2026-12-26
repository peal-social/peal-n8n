import type {
  IHookFunctions,
  INodeType,
  INodeTypeDescription,
  IWebhookFunctions,
  IWebhookResponseData,
} from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";

import { pealWebhookCredentialTest } from "./credential-test.js";

export class PealTrigger implements INodeType {
  description: INodeTypeDescription = {
    credentials: [
      {
        name: "pealWebhookApi",
        required: true,
        testedBy: "pealWebhookCredentialTest",
      },
    ],
    defaults: {
      name: "Peal Trigger",
    },
    description: "Start a workflow when Peal delivers a signed webhook event",
    displayName: "Peal Trigger",
    group: ["trigger"],
    icon: {
      dark: "file:../../icons/peal.dark.svg",
      light: "file:../../icons/peal.svg",
    },
    inputs: [],
    name: "pealTrigger",
    outputs: [NodeConnectionTypes.Main],
    properties: [
      {
        displayName:
          "Peal requires a signed-in owner to register webhooks. Copy the Webhook URL above into Peal Settings → Webhooks, then paste the signing secret into the Peal Webhook API credential.",
        name: "notice",
        type: "notice",
        default: "",
      },
      {
        displayName: "Trigger On",
        name: "triggerOn",
        type: "options",
        default: "all",
        options: [
          {
            name: "All Events",
            value: "all",
          },
        ],
      },
    ],
    subtitle: '={{$parameter["triggerOn"]}}',
    version: 1,
    webhooks: [
      {
        httpMethod: "POST",
        name: "default",
        path: "webhook",
        responseMode: "onReceived",
      },
    ],
  };

  methods = {
    credentialTest: {
      pealWebhookCredentialTest,
    },
  };

  webhookMethods = {
    default: {
      async checkExists(this: IHookFunctions): Promise<boolean> {
        return await Promise.resolve(true);
      },
      async create(this: IHookFunctions): Promise<boolean> {
        return await Promise.resolve(true);
      },
      async delete(this: IHookFunctions): Promise<boolean> {
        return await Promise.resolve(true);
      },
    },
  };

  async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
    const body = this.getBodyData();

    return await Promise.resolve({
      workflowData: [this.helpers.returnJsonArray(body)],
    });
  }
}
