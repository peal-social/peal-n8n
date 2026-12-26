import type { IDataObject, IHttpRequestOptions } from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { analyticsResource } from "../nodes/Peal/actions/analytics/index.js";
import { connectionResource } from "../nodes/Peal/actions/connection/index.js";
import { mediaResource } from "../nodes/Peal/actions/media/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import { reviewResource } from "../nodes/Peal/actions/review/index.js";
import { webhookResource } from "../nodes/Peal/actions/webhook/index.js";
import { toPealApiError } from "../nodes/Peal/transport/errors.js";
import { asText } from "../nodes/Peal/transport/parse.js";
import { resolveIsoTimestamp } from "../nodes/Peal/transport/time.js";
import { FAKE_PEAL_NODE, makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

describe("Audit Round 3 fixes", () => {
  it("serializes empty POST JSON bodies as '{}' so n8n does not strip them", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return { data: { delivered: true, deliveryId: "del_1" } };
      },
      parameters: {
        additionalFields: {},
        endpointId: { mode: "id", value: "wh_1" },
      },
    });

    await webhookResource.execute(ctx, "sendTest", 0, {});

    expect(requests[0]?.body).toBe("{}");
  });

  it("preserves Peal REST hint description when response.data is a parsed object inside NodeApiError", () => {
    const axiosLike = Object.assign(
      new Error("Request failed with status code 403"),
      {
        response: {
          data: {
            error: {
              code: "FORBIDDEN_SCOPE",
              hint: "Add ads:propose on the API key",
              message: "Missing ads:propose",
            },
          },
          status: 403,
        },
      }
    );

    const n8nWrapped = new NodeApiError(FAKE_PEAL_NODE, {
      message: axiosLike.message,
      response: axiosLike.response,
    });

    n8nWrapped.cause = axiosLike;

    const first = toPealApiError(FAKE_PEAL_NODE, n8nWrapped, 0);
    const second = toPealApiError(FAKE_PEAL_NODE, first, 0);

    expect({
      firstDescription: first.description,
      firstMessage: first.message,
      secondDescription: second.description,
      secondMessage: second.message,
    }).toStrictEqual({
      firstDescription: "Add ads:propose on the API key",
      firstMessage: "Missing ads:propose [item 0]",
      secondDescription: "Add ads:propose on the API key",
      secondMessage: "Missing ads:propose [item 0]",
    });
  });

  it("interprets YYYY-MM-DD in the configured timezone and rejects impossible calendar dates", () => {
    expect({
      dateOnlyNy: resolveIsoTimestamp("2026-06-15", "America/New_York"),
      impossibleDate: resolveIsoTimestamp("2026-02-30T12:00:00", "UTC"),
    }).toStrictEqual({
      dateOnlyNy: "2026-06-15T04:00:00.000Z",
      impossibleDate: undefined,
    });
  });

  it("accepts array and numeric expressions for list and cursor inputs", async () => {
    const requests: IHttpRequestOptions[] = [];

    const makeCapturingCtx = (parameters: IDataObject) =>
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: (_cred, opts) => {
          requests.push(opts);

          return { data: { ok: true } };
        },
        parameters,
      });

    await reviewResource.execute(
      makeCapturingCtx({
        additionalFields: { commandId: "cmd_rev_1", reviewBatchId: "rev_1" },
        expiresAt: "2026-07-01T12:00:00Z",
        postIds: ["post_1", "post_2"],
        title: "Client Review",
      }),
      "createBatch",
      0,
      {}
    );

    await connectionResource.execute(
      makeCapturingCtx({
        additionalFields: { scopes: ["w_member_social", "r_liteprofile"] },
        platform: "linkedin",
        profileId: { mode: "id", value: "prof_1" },
        redirectUrl: "https://example.com/cb",
      }),
      "createConnectSession",
      0,
      {}
    );

    await connectionResource.execute(
      makeCapturingCtx({
        selectedAccountIds: ["ext_1", "ext_2"],
        sessionId: "cs_1",
      }),
      "finalizeConnectSession",
      0,
      {}
    );

    await mediaResource.execute(
      makeCapturingCtx({
        mediaId: "med_1",
        partNumbers: [1, 2],
      }),
      "resignParts",
      0,
      {}
    );

    await analyticsResource.execute(
      makeCapturingCtx({
        filters: { since: 42 },
      }),
      "getDelta",
      0,
      {}
    );

    expect(requests.map((req) => req.body ?? req.qs)).toStrictEqual([
      {
        commandId: "cmd_rev_1",
        input: {
          expiresAt: "2026-07-01T12:00:00.000Z",
          postIds: ["post_1", "post_2"],
          reviewBatchId: "rev_1",
          title: "Client Review",
          workspaceId: "ws_synthetic_1",
        },
      },
      {
        platform: "linkedin",
        profileId: "prof_1",
        redirectUrl: "https://example.com/cb",
        scopes: ["w_member_social", "r_liteprofile"],
      },
      { selectedAccountIds: ["ext_1", "ext_2"] },
      { partNumbers: [1, 2] },
      { since: "42" },
    ]);
  });

  it("accepts array followUp mediaIds and coerces string returnAll='false' on Post", async () => {
    const requests: IHttpRequestOptions[] = [];

    const createCtx = makeMockExecuteContext({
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

        return { ok: true };
      },
      parameters: {
        additionalFields: {
          followUps: {
            item: [{ mediaIds: ["med_1", "med_2"], text: "Reply" }],
          },
        },
        publishMode: "draft",
        socialAccountIds: ["acc_1"],
        text: "Lead",
      },
    });

    await postResource.execute(createCtx, "create", 0, {});

    const listCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: () => ({
        posts: {
          post_1: { postId: "post_1", status: "draft" },
          post_2: { postId: "post_2", status: "draft" },
          post_3: { postId: "post_3", status: "draft" },
        },
      }),
      parameters: {
        filters: {},
        limit: 1,
        outputMode: "simplified",
        returnAll: "false",
      },
    });

    const listed = await postResource.execute(listCtx, "getMany", 0, {});

    expect(requests[1]?.body).toMatchObject({
      input: {
        parts: [
          { mediaIds: [], text: "Lead" },
          { mediaIds: ["med_1", "med_2"], text: "Reply" },
        ],
      },
    });
    expect(listed).toHaveLength(1);
  });

  it("prefixes connection URL placeholders with 'e.g. '", () => {
    const placeholders: string[] = [];

    for (const prop of connectionResource.description) {
      const topPlaceholder = asText(prop.placeholder);

      if (topPlaceholder !== undefined && topPlaceholder.includes("http")) {
        placeholders.push(topPlaceholder);
      }

      if ("options" in prop && Array.isArray(prop.options)) {
        for (const opt of prop.options) {
          const nestedPlaceholder =
            "placeholder" in opt ? asText(opt.placeholder) : undefined;

          if (
            nestedPlaceholder !== undefined &&
            nestedPlaceholder.includes("http")
          ) {
            placeholders.push(nestedPlaceholder);
          }
        }
      }
    }

    expect(placeholders).toStrictEqual([
      "e.g. https://bsky.social",
      "e.g. https://app.example.com/callback",
    ]);
  });
});
