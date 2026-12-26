import type {
  ICredentialDataDecryptedObject,
  IDataObject,
  INodeExecutionData,
  INodeType,
  INodeTypeDescription,
  IWebhookResponseData,
  NodeParameterValueType,
} from "n8n-workflow";
import { NodeConnectionTypes } from "n8n-workflow";

import {
  asBoolean,
  asDataObject,
  asNumber,
  asRecordArray,
  asStringArray,
  asText,
  isRecord,
  parseJsonObjectInput,
} from "../Peal/transport/parse.js";
import { pealWebhookCredentialTest } from "./credential-test.js";
import { PEAL_WEBHOOK_EVENT_OPTIONS } from "./events.js";
import type { RawBodyRequest } from "./raw-body.js";
import { readWebhookRawBody } from "./raw-body.js";
import type { WebhookHeaders } from "./signature.js";
import {
  DEFAULT_TIMESTAMP_TOLERANCE_SECONDS,
  verifyWebhookSignature,
} from "./signature.js";

export interface WebhookHttpResponse {
  status: (code: number) => {
    json: (body: IDataObject) => void;
  };
}

export interface PealWebhookContext {
  getCredentials: (type: string) => Promise<ICredentialDataDecryptedObject>;
  getHeaderData: () => WebhookHeaders;
  getNodeParameter: (
    parameterName: string,
    fallbackValue?: NodeParameterValueType | IDataObject
  ) => NodeParameterValueType | object;
  getRequestObject: () => RawBodyRequest;
  getResponseObject: () => WebhookHttpResponse;
  helpers: {
    returnJsonArray: (
      jsonData: IDataObject | IDataObject[]
    ) => INodeExecutionData[];
  };
}

interface TriggerOptions {
  acceptTestEvents: boolean;
  profileId: string | undefined;
  socialAccountId: string | undefined;
  toleranceSeconds: number;
}

const parseWebhookBody = (rawBody: Buffer): IDataObject | undefined => {
  try {
    const parsed = parseJsonObjectInput(rawBody.toString("utf-8"));

    return parsed === undefined ? undefined : asDataObject(parsed);
  } catch {
    return undefined;
  }
};

const readTriggerOptions = (ctx: PealWebhookContext): TriggerOptions => {
  const rawOptions = ctx.getNodeParameter("options", {});
  const options = isRecord(rawOptions) ? asDataObject(rawOptions) : {};
  const rawTolerance = asNumber(options.timestampToleranceSeconds);

  return {
    acceptTestEvents: asBoolean(options.acceptTestEvents) ?? true,
    profileId: asText(options.profileId),
    socialAccountId: asText(options.socialAccountId),
    toleranceSeconds:
      rawTolerance === undefined || rawTolerance < 0
        ? DEFAULT_TIMESTAMP_TOLERANCE_SECONDS
        : rawTolerance,
  };
};

const matchesSocialAccountId = (
  data: IDataObject | undefined,
  expectedId: string
): boolean => {
  if (data === undefined) {
    return false;
  }

  if (asText(data.socialAccountId) === expectedId) {
    return true;
  }

  for (const target of asRecordArray(data.targets)) {
    if (asText(target.socialAccountId) === expectedId) {
      return true;
    }
  }

  return false;
};

const matchesEventFilters = (
  ctx: PealWebhookContext,
  eventType: string | undefined,
  data: IDataObject | undefined,
  options: TriggerOptions
): boolean => {
  const triggerOn =
    asText(ctx.getNodeParameter("triggerOn", "specific")) ?? "specific";

  if (triggerOn === "specific") {
    const selectedEvents = asStringArray(ctx.getNodeParameter("events", []));

    if (eventType === undefined || !selectedEvents.includes(eventType)) {
      return false;
    }
  }

  if (
    options.profileId !== undefined &&
    (data === undefined || asText(data.profileId) !== options.profileId)
  ) {
    return false;
  }

  if (
    options.socialAccountId !== undefined &&
    !matchesSocialAccountId(data, options.socialAccountId)
  ) {
    return false;
  }

  return true;
};

const rejectResponse = (
  res: WebhookHttpResponse,
  statusCode: number,
  body: IDataObject
): IWebhookResponseData => {
  res.status(statusCode).json(body);

  return { noWebhookResponse: true };
};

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
        default: "specific",
        options: [
          {
            name: "All Events",
            value: "all",
          },
          {
            name: "Specific Events",
            value: "specific",
          },
        ],
      },
      {
        displayName: "Events",
        name: "events",
        type: "multiOptions",
        required: true,
        displayOptions: {
          show: {
            triggerOn: ["specific"],
          },
        },
        default: ["post.published"],
        description: "Events that start this workflow",
        options: PEAL_WEBHOOK_EVENT_OPTIONS,
      },
      {
        displayName: "Options",
        name: "options",
        type: "collection",
        placeholder: "Add Option",
        default: {},
        options: [
          {
            displayName: "Accept Test Events",
            name: "acceptTestEvents",
            type: "boolean",
            default: true,
            description:
              "Whether to trigger on synthetic test events sent from Peal Settings or the Send Test Event action",
          },
          {
            displayName: "Profile ID",
            name: "profileId",
            type: "string",
            default: "",
            description:
              "Only trigger when the event payload matches this Profile ID. Events without a profileId field (such as post.published) will be ignored while this filter is set.",
          },
          {
            displayName: "Social Account ID",
            name: "socialAccountId",
            type: "string",
            default: "",
            description:
              "Only trigger when the event payload matches this Social Account ID. Events without a socialAccountId field (such as post.published) will be ignored while this filter is set.",
          },
          {
            displayName: "Timestamp Tolerance (Seconds)",
            name: "timestampToleranceSeconds",
            type: "number",
            typeOptions: {
              maxValue: 3600,
              minValue: 0,
            },
            default: DEFAULT_TIMESTAMP_TOLERANCE_SECONDS,
            description:
              "Maximum allowed age for webhook timestamps in seconds. Set to 0 to disable timestamp freshness checks.",
          },
        ],
      },
    ],
    subtitle:
      '={{$parameter["triggerOn"] === "all" ? "All Events" : ($parameter["events"]?.length ? $parameter["events"].join(", ") : "Specific Events")}}',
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
      async checkExists(): Promise<boolean> {
        return await Promise.resolve(true);
      },
      async create(): Promise<boolean> {
        return await Promise.resolve(true);
      },
      async delete(): Promise<boolean> {
        return await Promise.resolve(true);
      },
    },
  };

  async webhook(this: PealWebhookContext): Promise<IWebhookResponseData> {
    const credentials = await this.getCredentials("pealWebhookApi");
    const signingSecret = asText(credentials.signingSecret) ?? "";
    const req = this.getRequestObject();
    const res = this.getResponseObject();

    const rawBody = await readWebhookRawBody(req);

    if (rawBody === undefined) {
      return rejectResponse(res, 400, { message: "Missing raw webhook body" });
    }

    const options = readTriggerOptions(this);

    const verified = verifyWebhookSignature({
      headers: this.getHeaderData(),
      rawBody,
      secret: signingSecret,
      toleranceSeconds: options.toleranceSeconds,
    });

    if (!verified.ok) {
      return rejectResponse(res, 401, {
        message: "Invalid webhook signature",
      });
    }

    const body = parseWebhookBody(rawBody);

    if (body === undefined) {
      return rejectResponse(res, 400, {
        message: "Invalid JSON webhook payload",
      });
    }

    const eventType = asText(body.type);
    const data = isRecord(body.data) ? asDataObject(body.data) : undefined;

    const isSynthetic =
      eventType === "webhook.test" ||
      (data !== undefined && asBoolean(data.synthetic) === true);

    if (isSynthetic) {
      if (!options.acceptTestEvents) {
        return rejectResponse(res, 200, {
          ignored: true,
          reason: "synthetic_test_event_disabled",
        });
      }
    } else if (!matchesEventFilters(this, eventType, data, options)) {
      return rejectResponse(res, 200, { ignored: true });
    }

    return {
      workflowData: [
        this.helpers.returnJsonArray({
          ...body,
          _webhook: {
            id: verified.id,
            synthetic: isSynthetic,
            timestamp: verified.timestamp,
            verified: true,
          },
        }),
      ],
    };
  }
}
