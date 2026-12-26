import type {
  IDataObject,
  IHttpRequestOptions,
  JsonObject,
} from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { adResource } from "../nodes/Peal/actions/ad/index.js";
import { analyticsResource } from "../nodes/Peal/actions/analytics/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import { reviewResource } from "../nodes/Peal/actions/review/index.js";
import { toPealApiError } from "../nodes/Peal/transport/errors.js";
import { FAKE_PEAL_NODE, makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

const capturePostExecution = (parameters: IDataObject, operation: string) => {
  const requests: IHttpRequestOptions[] = [];

  const ctx = makeMockExecuteContext({
    credentials: WS_CREDS,
    onAuthRequest: (_cred, opts) => {
      requests.push(opts);

      if (opts.url.includes("WorkspaceConnections")) {
        return {
          connections: {
            acc_1: { platform: "linkedin", socialAccountId: "acc_1" },
          },
        };
      }

      return { ok: true, reply: {} };
    },
    parameters,
  });

  return {
    requests,
    run: async () => await postResource.execute(ctx, operation, 0, {}),
  };
};

const makeDomainRejectionError = (data: JsonObject) => {
  const axiosLike = Object.assign(
    new Error("Request failed with status code 422"),
    { response: { data, status: 422 } }
  );

  const n8nWrapped = new NodeApiError(FAKE_PEAL_NODE, {
    message: axiosLike.message,
    response: axiosLike.response,
  });

  n8nWrapped.cause = axiosLike;

  return toPealApiError(FAKE_PEAL_NODE, n8nWrapped, 0);
};

describe("Audit Round 4 fixes", () => {
  it("produces identical deterministic payloads across retries with the same Command ID", async () => {
    const createParams: IDataObject = {
      additionalFields: { commandId: "cmd_retry_create" },
      publishMode: "schedule",
      scheduledAt: "2026-06-15T10:00:00Z",
      socialAccountIds: ["acc_1"],
      text: "Deterministic post",
      timeZone: "UTC",
    };

    const createA = capturePostExecution(createParams, "create");
    const createB = capturePostExecution(createParams, "create");

    await createA.run();
    await createB.run();

    const updateParams: IDataObject = {
      additionalFields: { commandId: "cmd_retry_update" },
      postId: { mode: "id", value: "post_1" },
      socialAccountIds: ["acc_1"],
      text: "Updated post",
    };

    const updateA = capturePostExecution(updateParams, "update");
    const updateB = capturePostExecution(updateParams, "update");

    await updateA.run();
    await updateB.run();

    expect(createA.requests.slice(1).map((req) => req.body)).toStrictEqual(
      createB.requests.slice(1).map((req) => req.body)
    );
    expect(updateA.requests[1]?.body).toStrictEqual(updateB.requests[1]?.body);
  });

  it("derives deterministic proposalId and reviewBatchId when Command ID is set", async () => {
    const adBodies: unknown[] = [];
    const reviewBodies: unknown[] = [];

    const runAd = async () => {
      const ctx = makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: (_cred, opts) => {
          adBodies.push(opts.body);

          return { ok: true };
        },
        parameters: {
          adAccountId: { mode: "id", value: "act_1" },
          additionalFields: { commandId: "cmd_ad_retry" },
          campaignId: "cmp_1",
          currentValue: "1000",
          estimatedDailySpendDeltaCents: 200,
          field: "daily_budget",
          kind: "budget_increase",
          linkedPostId: { mode: "id", value: "post_1" },
          network: "meta",
          proposedDailyBudgetCents: 1200,
          proposedValue: "1200",
          rationale: "Scale top performer",
          targetRef: "cmp_1",
        },
      });

      await adResource.execute(ctx, "proposeLinkedAdChange", 0, {});
    };

    const runReview = async () => {
      const ctx = makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: (_cred, opts) => {
          reviewBodies.push(opts.body);

          return { ok: true };
        },
        parameters: {
          additionalFields: { commandId: "cmd_rev_retry" },
          expiresAt: "2026-07-01T12:00:00Z",
          postIds: ["post_1"],
          title: "Retry Batch",
        },
      });

      await reviewResource.execute(ctx, "createBatch", 0, {});
    };

    await runAd();
    await runAd();
    await runReview();
    await runReview();

    expect(adBodies[0]).toStrictEqual(adBodies[1]);
    expect(reviewBodies[0]).toStrictEqual(reviewBodies[1]);
  });

  it("surfaces domain rejection _tag and structured details even when body.reason is absent", () => {
    const known = makeDomainRejectionError({
      _tag: "XMonthlyCapExceeded",
      capCents: 1000,
      projectedSpendCents: 1200,
    });

    const unknown = makeDomainRejectionError({
      _tag: "FutureDomainRejection",
      code: "x_9",
    });

    expect({
      knownDescription: known.description,
      knownMessage: known.message,
      unknownDescription: unknown.description,
      unknownMessage: unknown.message,
    }).toStrictEqual({
      knownDescription:
        "Increase the monthly X spend cap in Peal Settings or remove X targets from this post (capCents=1000, projectedSpendCents=1200)",
      knownMessage: "Workspace monthly X usage cap reached [item 0]",
      unknownDescription: "code=x_9",
      unknownMessage:
        "Peal declined the request (FutureDomainRejection) [item 0]",
    });
  });

  it("rejects ISO timestamps passed to Analytics Get Delta 'Since' cursor", async () => {
    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      parameters: {
        filters: { since: "2026-06-01T00:00:00Z" },
      },
    });

    await expect(
      analyticsResource.execute(ctx, "getDelta", 0, {})
    ).rejects.toThrow("Invalid 'Since' cursor value");
  });

  it("allows Post Update to clear an existing internal Title with empty string", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        if (opts.url.includes("WorkspaceConnections")) {
          return {
            connections: {
              acc_1: { platform: "x", socialAccountId: "acc_1" },
            },
          };
        }

        return { ok: true, reply: { revision: 2 } };
      },
      parameters: {
        additionalFields: { title: "" },
        postId: { mode: "id", value: "post_1" },
        socialAccountIds: ["acc_1"],
        text: "Updated without title",
      },
    });

    await postResource.execute(ctx, "update", 0, {});

    expect(requests[1]?.body).toMatchObject({
      input: { title: "" },
    });
  });

  it("names Time Zone when an invalid IANA time zone is supplied to Post Schedule", async () => {
    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      parameters: {
        additionalFields: {},
        postId: { mode: "id", value: "post_1" },
        scheduledAt: "2026-06-15T10:00:00",
        timeZone: "Not/A_Zone",
      },
    });

    await expect(postResource.execute(ctx, "schedule", 0, {})).rejects.toThrow(
      "Invalid Time Zone value"
    );
  });
});
