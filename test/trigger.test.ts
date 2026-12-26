import type { ICredentialDataDecryptedObject, IDataObject } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import openapi from "../contract/openapi.json";
import {
  PEAL_WEBHOOK_EVENT_OPTIONS,
  SUBSCRIBABLE_EVENT_TYPES,
} from "../nodes/PealTrigger/events.js";
import type { PealWebhookContext } from "../nodes/PealTrigger/PealTrigger.node.js";
import { PealTrigger } from "../nodes/PealTrigger/PealTrigger.node.js";
import type { RawBodyRequest } from "../nodes/PealTrigger/raw-body.js";
import { readWebhookRawBody } from "../nodes/PealTrigger/raw-body.js";
import type { WebhookHeaders } from "../nodes/PealTrigger/signature.js";
import {
  signWebhookPayload,
  verifyWebhookSignature,
} from "../nodes/PealTrigger/signature.js";

const SYNTHETIC_WHSEC_KEY = `whsec_${Buffer.from("synthetic-webhook-key-v2-32bytes").toString("base64")}`;
const SYNTHETIC_RAW_KEY = ["synthetic", "raw", "utf-8", "key"].join("-");
const SYNTHETIC_OLD_KEY = `whsec_${Buffer.from("synthetic-old-key").toString("base64")}`;
const SYNTHETIC_OTHER_KEY = ["synthetic", "different", "key"].join("-");

interface MockTriggerParameters {
  events?: string[];
  options?: IDataObject;
  triggerOn?: string;
}

interface MockWebhookOptions {
  headers?: WebhookHeaders;
  parameters?: MockTriggerParameters;
  rawBody?: Buffer | string;
  readRawBody?: (req: RawBodyRequest) => Promise<void>;
  signingSecret?: string;
}

interface RecordedResponse {
  body: IDataObject | undefined;
  statusCode: number | undefined;
}

interface WebhookTestHarness {
  context: PealWebhookContext;
  recorded: RecordedResponse;
}

interface SignedRequestFixture {
  headers: WebhookHeaders;
  rawBody: Buffer;
  timestamp: number;
}

const makeWebhookTestHarness = (
  options: MockWebhookOptions = {}
): WebhookTestHarness => {
  const recorded: RecordedResponse = {
    body: undefined,
    statusCode: undefined,
  };

  const request: RawBodyRequest = {
    rawBody: options.rawBody,
  };

  if (options.readRawBody !== undefined) {
    const loader = options.readRawBody;

    request.readRawBody = async () => {
      await loader(request);
    };
  }

  const credentials: ICredentialDataDecryptedObject = {
    signingSecret: options.signingSecret ?? SYNTHETIC_WHSEC_KEY,
  };

  const context: PealWebhookContext = {
    getCredentials: async () => await Promise.resolve(credentials),
    getHeaderData: () => options.headers ?? {},
    getNodeParameter: (name, fallback) => {
      if (name === "triggerOn" && options.parameters?.triggerOn !== undefined) {
        return options.parameters.triggerOn;
      }

      if (name === "events" && options.parameters?.events !== undefined) {
        return options.parameters.events;
      }

      if (name === "options" && options.parameters?.options !== undefined) {
        return options.parameters.options;
      }

      return fallback ?? "";
    },
    getRequestObject: () => request,
    getResponseObject: () => ({
      status: (code: number) => {
        recorded.statusCode = code;

        return {
          json: (body: IDataObject) => {
            recorded.body = body;
          },
        };
      },
    }),
    helpers: {
      returnJsonArray: (input) =>
        (Array.isArray(input) ? input : [input]).map((json) => ({ json })),
    },
  };

  return { context, recorded };
};

const makeSignedRequest = (
  payload: IDataObject,
  secret = SYNTHETIC_WHSEC_KEY,
  id = "whd_synthetic_1"
): SignedRequestFixture => {
  const timestamp = Math.floor(Date.now() / 1000);
  const rawBody = Buffer.from(JSON.stringify(payload), "utf-8");
  const signature = signWebhookPayload({ id, rawBody, secret, timestamp });

  return {
    headers: {
      "webhook-id": id,
      "webhook-signature": signature,
      "webhook-timestamp": String(timestamp),
    },
    rawBody,
    timestamp,
  };
};

describe("PealTrigger event catalog and node description", () => {
  it("matches all 23 SubscribableEventType values in OpenAPI verbatim", () => {
    const openapiEvents =
      openapi.components.schemas.RegisterWebhookEndpointInput.properties.events
        .items.enum;

    expect(SUBSCRIBABLE_EVENT_TYPES).toHaveLength(23);
    expect([...SUBSCRIBABLE_EVENT_TYPES].toSorted()).toStrictEqual(
      [...openapiEvents].toSorted()
    );
  });

  it("sorts event options strictly A-Z by name and omits usableAsTool", () => {
    const names = PEAL_WEBHOOK_EVENT_OPTIONS.map((option) => option.name);

    const sortedNames = [...names].toSorted((left, right) =>
      left.localeCompare(right)
    );

    const trigger = new PealTrigger();

    expect(names).toStrictEqual(sortedNames);
    expect("usableAsTool" in trigger.description).toBeFalsy();
  });

  it("keeps webhookMethods.default manual with zero HTTP calls", async () => {
    const trigger = new PealTrigger();

    const results = await Promise.all([
      trigger.webhookMethods.default.checkExists(),
      trigger.webhookMethods.default.create(),
      trigger.webhookMethods.default.delete(),
    ]);

    expect(results).toStrictEqual([true, true, true]);
    expect(trigger.description.webhooks?.[0]?.httpMethod).toBe("POST");
  });
});

describe("Standard Webhooks HMAC-SHA256 signing and verification", () => {
  it("verifies whsec_ base64 and raw UTF-8 secrets", () => {
    const rawBody = Buffer.from('{"type":"post.published"}', "utf-8");
    const timestamp = 1_750_000_000;

    const whsecSig = signWebhookPayload({
      id: "msg_1",
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      timestamp,
    });

    const rawSig = signWebhookPayload({
      id: "msg_2",
      rawBody: '{"type":"post.published"}',
      secret: SYNTHETIC_RAW_KEY,
      timestamp,
    });

    const whsecResult = verifyWebhookSignature({
      headers: {
        "Webhook-Id": "msg_1",
        "Webhook-Signature": whsecSig,
        "Webhook-Timestamp": String(timestamp),
      },
      nowSeconds: timestamp + 10,
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
    });

    const rawResult = verifyWebhookSignature({
      headers: {
        "webhook-id": "msg_2",
        "webhook-signature": rawSig,
        "webhook-timestamp": String(timestamp),
      },
      nowSeconds: timestamp + 10,
      rawBody: '{"type":"post.published"}',
      secret: SYNTHETIC_RAW_KEY,
    });

    expect(whsecResult).toStrictEqual({
      id: "msg_1",
      ok: true,
      timestamp,
    });
    expect(rawResult).toStrictEqual({
      id: "msg_2",
      ok: true,
      timestamp,
    });
  });

  it("supports space-delimited multi-signature rotation headers", () => {
    const rawBody = Buffer.from('{"type":"media.ready"}', "utf-8");
    const timestamp = 1_750_000_000;

    const oldSig = signWebhookPayload({
      id: "msg_rot",
      rawBody,
      secret: SYNTHETIC_OLD_KEY,
      timestamp,
    });

    const currentSig = signWebhookPayload({
      id: "msg_rot",
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      timestamp,
    });

    const result = verifyWebhookSignature({
      headers: {
        "webhook-id": ["msg_rot"],
        "webhook-signature": `${oldSig} ${currentSig}`,
        "webhook-timestamp": String(timestamp),
      },
      nowSeconds: timestamp,
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
    });

    expect(result).toStrictEqual({
      id: "msg_rot",
      ok: true,
      timestamp,
    });
  });

  it("rejects tampered bodies and wrong secrets as mismatch", () => {
    const rawBody = Buffer.from('{"type":"post.published","data":{}}', "utf-8");
    const timestamp = 1_750_000_000;

    const sig = signWebhookPayload({
      id: "msg_tamper",
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      timestamp,
    });

    const tampered = verifyWebhookSignature({
      headers: {
        "webhook-id": "msg_tamper",
        "webhook-signature": sig,
        "webhook-timestamp": String(timestamp),
      },
      nowSeconds: timestamp,
      rawBody: Buffer.from('{"type":"post.failed","data":{}}', "utf-8"),
      secret: SYNTHETIC_WHSEC_KEY,
    });

    const wrongSecret = verifyWebhookSignature({
      headers: {
        "webhook-id": "msg_tamper",
        "webhook-signature": sig,
        "webhook-timestamp": String(timestamp),
      },
      nowSeconds: timestamp,
      rawBody,
      secret: SYNTHETIC_OTHER_KEY,
    });

    expect(tampered).toStrictEqual({ ok: false, reason: "mismatch" });
    expect(wrongSecret).toStrictEqual({ ok: false, reason: "mismatch" });
  });

  it("enforces replay window for past/future timestamps and disables when tolerance is 0", () => {
    const rawBody = Buffer.from('{"type":"analytics.synced"}', "utf-8");
    const timestamp = 1_750_000_000;

    const sig = signWebhookPayload({
      id: "msg_ts",
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      timestamp,
    });

    const headers: WebhookHeaders = {
      "webhook-id": "msg_ts",
      "webhook-signature": sig,
      "webhook-timestamp": String(timestamp),
    };

    const tooOld = verifyWebhookSignature({
      headers,
      nowSeconds: timestamp + 301,
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      toleranceSeconds: 300,
    });

    const tooFuture = verifyWebhookSignature({
      headers,
      nowSeconds: timestamp - 301,
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      toleranceSeconds: 300,
    });

    const disabledCheck = verifyWebhookSignature({
      headers,
      nowSeconds: timestamp + 99_999,
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      toleranceSeconds: 0,
    });

    expect(tooOld).toStrictEqual({ ok: false, reason: "stale" });
    expect(tooFuture).toStrictEqual({ ok: false, reason: "stale" });
    expect(disabledCheck).toStrictEqual({
      id: "msg_ts",
      ok: true,
      timestamp,
    });
  });

  it("returns malformed for missing/bad headers and empty_secret for empty secrets", () => {
    const rawBody = Buffer.from("{}", "utf-8");

    const emptySecret = verifyWebhookSignature({
      headers: {},
      rawBody,
      secret: "   ",
    });

    const missingHeaders = verifyWebhookSignature({
      headers: { "webhook-id": "msg_1" },
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
    });

    const badTimestamp = verifyWebhookSignature({
      headers: {
        "webhook-id": "msg_1",
        "webhook-signature": "v1,abc",
        "webhook-timestamp": "not-a-timestamp",
      },
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
    });

    const badSigVersion = verifyWebhookSignature({
      headers: {
        "webhook-id": "msg_1",
        "webhook-signature": "v2,abc",
        "webhook-timestamp": "1750000000",
      },
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
    });

    expect(emptySecret).toStrictEqual({ ok: false, reason: "empty_secret" });
    expect(missingHeaders).toStrictEqual({ ok: false, reason: "malformed" });
    expect(badTimestamp).toStrictEqual({ ok: false, reason: "malformed" });
    expect(badSigVersion).toStrictEqual({ ok: false, reason: "malformed" });
  });
});

describe("PealTrigger.webhook handler", () => {
  it("triggers workflow on a valid signed post.published event with _webhook metadata", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: { postId: "post_1", workspaceId: "ws_1" },
      event_id: "evt_1",
      timestamp: 1_750_000_000,
      type: "post.published",
    });

    const { context } = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: { events: ["post.published"], triggerOn: "specific" },
      rawBody: signed.rawBody,
    });

    const result = await trigger.webhook.call(context);
    const firstItem = result.workflowData?.[0]?.[0]?.json;

    expect(firstItem).toMatchObject({
      _webhook: {
        id: "whd_synthetic_1",
        synthetic: false,
        timestamp: signed.timestamp,
        verified: true,
      },
      type: "post.published",
    });
  });

  it("responds 401 on tampered signature and 400 on missing raw body", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: { postId: "post_1" },
      type: "post.published",
    });

    const invalidSig = makeWebhookTestHarness({
      headers: signed.headers,
      rawBody: Buffer.from('{"type":"post.failed"}', "utf-8"),
    });

    const missingBody = makeWebhookTestHarness({
      headers: signed.headers,
    });

    const invalidRes = await trigger.webhook.call(invalidSig.context);
    const missingRes = await trigger.webhook.call(missingBody.context);

    expect(invalidRes).toStrictEqual({ noWebhookResponse: true });
    expect(invalidSig.recorded.statusCode).toBe(401);
    expect(missingRes).toStrictEqual({ noWebhookResponse: true });
    expect(missingBody.recorded.statusCode).toBe(400);
  });

  it("responds 400 on validly signed non-JSON body", async () => {
    const trigger = new PealTrigger();
    const timestamp = Math.floor(Date.now() / 1000);
    const rawBody = Buffer.from("{not-valid-json", "utf-8");

    const signature = signWebhookPayload({
      id: "whd_bad_json",
      rawBody,
      secret: SYNTHETIC_WHSEC_KEY,
      timestamp,
    });

    const harness = makeWebhookTestHarness({
      headers: {
        "webhook-id": "whd_bad_json",
        "webhook-signature": signature,
        "webhook-timestamp": String(timestamp),
      },
      rawBody,
    });

    const result = await trigger.webhook.call(harness.context);

    expect(result).toStrictEqual({ noWebhookResponse: true });
    expect(harness.recorded.statusCode).toBe(400);
  });

  it("ignores unselected events in specific mode and triggers any event in all mode", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: { mediaId: "med_1", workspaceId: "ws_1" },
      type: "media.ready",
    });

    const specificHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: { events: ["post.published"], triggerOn: "specific" },
      rawBody: signed.rawBody,
    });

    const allHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: { triggerOn: "all" },
      rawBody: signed.rawBody,
    });

    const ignoredRes = await trigger.webhook.call(specificHarness.context);
    const allRes = await trigger.webhook.call(allHarness.context);

    expect(ignoredRes).toStrictEqual({ noWebhookResponse: true });
    expect(specificHarness.recorded).toStrictEqual({
      body: { ignored: true },
      statusCode: 200,
    });
    expect(allRes.workflowData?.[0]?.[0]?.json.type).toBe("media.ready");
  });

  it("allows synthetic test deliveries through filters when acceptTestEvents is true and ignores when false", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: {
        endpointId: "whe_1",
        synthetic: true,
        workspaceId: "ws_1",
      },
      event_id: "whd_test_1",
      type: "post.published",
    });

    const allowedHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: {
        events: ["media.ready"],
        options: {
          acceptTestEvents: true,
          profileId: "prof_1",
          socialAccountId: "sa_1",
        },
        triggerOn: "specific",
      },
      rawBody: signed.rawBody,
    });

    const disabledHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: {
        events: ["post.published"],
        options: { acceptTestEvents: false },
        triggerOn: "specific",
      },
      rawBody: signed.rawBody,
    });

    const allowedRes = await trigger.webhook.call(allowedHarness.context);
    const disabledRes = await trigger.webhook.call(disabledHarness.context);

    expect(allowedRes.workflowData?.[0]?.[0]?.json._webhook).toMatchObject({
      synthetic: true,
      verified: true,
    });
    expect(disabledRes).toStrictEqual({ noWebhookResponse: true });
    expect(disabledHarness.recorded).toStrictEqual({
      body: { ignored: true, reason: "synthetic_test_event_disabled" },
      statusCode: 200,
    });
  });

  it("handles webhook.test synthetic events based on acceptTestEvents", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: { endpointId: "whe_1", workspaceId: "ws_1" },
      type: "webhook.test",
    });

    const enabledHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: {
        events: ["post.published"],
        options: { acceptTestEvents: true, profileId: "prof_1" },
        triggerOn: "specific",
      },
      rawBody: signed.rawBody,
    });

    const disabledHarness = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: {
        options: { acceptTestEvents: false },
        triggerOn: "all",
      },
      rawBody: signed.rawBody,
    });

    const enabledRes = await trigger.webhook.call(enabledHarness.context);
    const disabledRes = await trigger.webhook.call(disabledHarness.context);

    expect(enabledRes.workflowData?.[0]?.[0]?.json._webhook).toMatchObject({
      synthetic: true,
      verified: true,
    });
    expect(disabledRes).toStrictEqual({ noWebhookResponse: true });
    expect(disabledHarness.recorded.statusCode).toBe(200);
  });

  it("filters events by profileId on connection.connected and post.partial", async () => {
    const trigger = new PealTrigger();

    const matching = makeSignedRequest({
      data: {
        platform: "linkedin",
        profileId: "prof_match",
        socialAccountId: "sa_1",
      },
      type: "connection.connected",
    });

    const nonMatching = makeSignedRequest({
      data: {
        postId: "post_1",
        profileId: "prof_other",
      },
      type: "post.partial",
    });

    const matchHarness = makeWebhookTestHarness({
      headers: matching.headers,
      parameters: {
        options: { profileId: "prof_match" },
        triggerOn: "all",
      },
      rawBody: matching.rawBody,
    });

    const missHarness = makeWebhookTestHarness({
      headers: nonMatching.headers,
      parameters: {
        options: { profileId: "prof_match" },
        triggerOn: "all",
      },
      rawBody: nonMatching.rawBody,
    });

    const matchRes = await trigger.webhook.call(matchHarness.context);
    const missRes = await trigger.webhook.call(missHarness.context);

    expect(matchRes.workflowData?.[0]?.[0]?.json.type).toBe(
      "connection.connected"
    );
    expect(missRes).toStrictEqual({ noWebhookResponse: true });
    expect(missHarness.recorded).toStrictEqual({
      body: { ignored: true },
      statusCode: 200,
    });
  });

  it("filters events by socialAccountId on data.socialAccountId and data.targets[].socialAccountId", async () => {
    const trigger = new PealTrigger();

    const directEvent = makeSignedRequest({
      data: {
        platform: "x",
        reconnected: false,
        socialAccountId: "sa_target",
      },
      type: "social_account.connected",
    });

    const targetsEvent = makeSignedRequest({
      data: {
        postId: "post_9",
        targets: [
          { socialAccountId: "sa_other", status: "published" },
          { socialAccountId: "sa_target", status: "published" },
        ],
      },
      type: "post.finished",
    });

    const missEvent = makeSignedRequest({
      data: {
        postId: "post_10",
        targets: [{ socialAccountId: "sa_other", status: "failed" }],
      },
      type: "post.finished",
    });

    const directRes = await trigger.webhook.call(
      makeWebhookTestHarness({
        headers: directEvent.headers,
        parameters: {
          options: { socialAccountId: "sa_target" },
          triggerOn: "all",
        },
        rawBody: directEvent.rawBody,
      }).context
    );

    const targetsRes = await trigger.webhook.call(
      makeWebhookTestHarness({
        headers: targetsEvent.headers,
        parameters: {
          options: { socialAccountId: "sa_target" },
          triggerOn: "all",
        },
        rawBody: targetsEvent.rawBody,
      }).context
    );

    const missHarness = makeWebhookTestHarness({
      headers: missEvent.headers,
      parameters: {
        options: { socialAccountId: "sa_target" },
        triggerOn: "all",
      },
      rawBody: missEvent.rawBody,
    });

    const missRes = await trigger.webhook.call(missHarness.context);

    expect(directRes.workflowData?.[0]?.[0]?.json.type).toBe(
      "social_account.connected"
    );
    expect(targetsRes.workflowData?.[0]?.[0]?.json.type).toBe("post.finished");
    expect(missRes).toStrictEqual({ noWebhookResponse: true });
    expect(missHarness.recorded.statusCode).toBe(200);
  });

  it("populates rawBody via readRawBody() side effect when initially undefined", async () => {
    const trigger = new PealTrigger();

    const signed = makeSignedRequest({
      data: { postId: "post_lazy", workspaceId: "ws_1" },
      type: "post.published",
    });

    const readSpy = vi.fn<(req: RawBodyRequest) => Promise<void>>(
      async (req) => {
        await Promise.resolve();
        req.rawBody = signed.rawBody;
      }
    );

    const directReq: RawBodyRequest = {
      readRawBody: async () => {
        await Promise.resolve();
        directReq.rawBody = Buffer.from('{"ok":true}', "utf-8");
      },
    };

    const loaded = await readWebhookRawBody(directReq);

    const { context } = makeWebhookTestHarness({
      headers: signed.headers,
      parameters: { events: ["post.published"], triggerOn: "specific" },
      readRawBody: readSpy,
    });

    const result = await trigger.webhook.call(context);

    expect(loaded?.toString("utf-8")).toBe('{"ok":true}');
    expect(readSpy).toHaveBeenCalledOnce();
    expect(result.workflowData?.[0]?.[0]?.json.type).toBe("post.published");
  });
});
