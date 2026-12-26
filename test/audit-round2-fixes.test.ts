import type { IHttpRequestOptions } from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { PealOAuth2Api } from "../credentials/PealOAuth2Api.credentials.js";
import { analyticsResource } from "../nodes/Peal/actions/analytics/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import { toPealApiError } from "../nodes/Peal/transport/errors.js";
import { resolveIsoTimestamp } from "../nodes/Peal/transport/time.js";
import { FAKE_PEAL_NODE, makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

describe("Audit Round 2 fixes", () => {
  it("parses Peal payloads inside n8n-wrapped NodeApiError and stays idempotent on second wrap", () => {
    const axiosLike = Object.assign(
      new Error("Request failed with status code 403"),
      {
        response: {
          data: {
            _tag: "HumanSessionRequired",
            action: "register a webhook endpoint",
          },
          status: 403,
        },
      }
    );

    const n8nWrapped = new NodeApiError(FAKE_PEAL_NODE, {
      message: axiosLike.message,
      statusCode: 403,
    });

    n8nWrapped.cause = axiosLike;
    n8nWrapped.message = "Forbidden - perhaps check your credentials?";
    n8nWrapped.description = "Request failed with status code 403";

    const first = toPealApiError(FAKE_PEAL_NODE, n8nWrapped, 0);
    const second = toPealApiError(FAKE_PEAL_NODE, first, 0);

    expect({
      firstDescription: first.description,
      firstHttpCode: first.httpCode,
      firstMessage: first.message,
      secondMessage: second.message,
    }).toStrictEqual({
      firstDescription:
        "Peal blocks API keys and OAuth tokens from performing this action. Sign in to the Peal web app as a workspace owner to run it",
      firstHttpCode: "403",
      firstMessage:
        "Human browser session required to register a webhook endpoint [item 0]",
      secondMessage:
        "Human browser session required to register a webhook endpoint [item 0]",
    });
  });

  it("parses JSON-stringified REST error bodies inside n8n-wrapped NodeApiError", () => {
    const axiosLike = Object.assign(
      new Error("Request failed with status code 403"),
      {
        response: {
          data: JSON.stringify({
            error: {
              code: "FORBIDDEN_SCOPE",
              hint: "Grant ads:propose on the API key",
              message: "Missing scope ads:propose",
            },
          }),
          status: 403,
        },
      }
    );

    const n8nWrapped = new NodeApiError(FAKE_PEAL_NODE, { statusCode: 403 });

    n8nWrapped.cause = axiosLike;

    const formatted = toPealApiError(FAKE_PEAL_NODE, n8nWrapped, 2);

    expect({
      description: formatted.description,
      httpCode: formatted.httpCode,
      message: formatted.message,
    }).toStrictEqual({
      description: "Grant ads:propose on the API key",
      httpCode: "403",
      message: "Missing scope ads:propose [item 2]",
    });
  });

  it("defaults PealOAuth2Api scopes to the Settings-granted scope set", () => {
    const cred = new PealOAuth2Api();
    const scopeProp = cred.properties.find((prop) => prop.name === "scope");

    expect(scopeProp?.default).toBe(
      '={{ $self["customScopes"] ? $self["enabledScopes"] : "openid profile email workspace:read workspace:write" }}'
    );
  });

  it("preserves exact milliseconds when resolving floating timestamps in any timezone", () => {
    expect({
      nyEndOfSecond: resolveIsoTimestamp(
        "2026-06-15T12:30:45.999",
        "America/New_York"
      ),
      utcMillis: resolveIsoTimestamp("2026-06-15T12:30:45.123", "UTC"),
    }).toStrictEqual({
      nyEndOfSecond: "2026-06-15T16:30:45.999Z",
      utcMillis: "2026-06-15T12:30:45.123Z",
    });
  });

  it("supports simplified, selectedFields, and raw output modes on analytics list endpoints while leaving 202 untouched", async () => {
    const fullPostRow = {
      avgWatchTimeMs: 4100,
      clicks: 12,
      comments: 4,
      completionRate: 0.72,
      connectionId: "conn_1",
      deltaSeq: 99,
      granularity: "day",
      impressions: 500,
      isFinalized: true,
      likes: 40,
      organizationId: "org_1",
      platform: "linkedin",
      platformPostId: "urn:li:share:1",
      postId: "post_1",
      profileId: "prof_1",
      quotes: 2,
      reach: 450,
      saves: 8,
      scope: "post",
      shares: 6,
      snapshotDate: "2026-06-15",
      syncedAt: "2026-06-15T12:00:00Z",
      views: 300,
      watchTimeMs: 123_000,
    };

    const makeAnalyticsCtx = (
      outputMode: string,
      selectedFields: string[] = []
    ) =>
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          body: {
            data: [fullPostRow],
            pagination: { hasMore: false, nextCursor: null },
          },
          statusCode: 200,
        }),
        parameters: {
          filters: {},
          limit: 10,
          outputMode,
          returnAll: false,
          selectedFields,
        },
      });

    const simplified = await analyticsResource.execute(
      makeAnalyticsCtx("simplified"),
      "getPostMetrics",
      0,
      {}
    );

    const selected = await analyticsResource.execute(
      makeAnalyticsCtx("selectedFields", ["clicks", "views"]),
      "getPostMetrics",
      0,
      {}
    );

    const raw = await analyticsResource.execute(
      makeAnalyticsCtx("raw"),
      "getPostMetrics",
      0,
      {}
    );

    expect(simplified).toStrictEqual([
      {
        comments: 4,
        connectionId: "conn_1",
        impressions: 500,
        likes: 40,
        platform: "linkedin",
        platformPostId: "urn:li:share:1",
        postId: "post_1",
        shares: 6,
        snapshotDate: "2026-06-15",
        views: 300,
      },
    ]);
    expect(selected).toStrictEqual([
      { clicks: 12, platformPostId: "urn:li:share:1", views: 300 },
    ]);
    expect(raw).toStrictEqual([fullPostRow]);
  });

  it("exposes mediaMeta (not dead mediaIds) on Post validate follow-ups and forwards parts[1].media", async () => {
    const requests: IHttpRequestOptions[] = [];

    const validateAdditional = postResource.description.find(
      (prop) =>
        prop.name === "additionalFields" &&
        prop.displayOptions?.show?.operation?.includes("validate") === true
    );

    const followUpsField = validateAdditional?.options?.find(
      (opt) => "name" in opt && opt.name === "followUps"
    );

    const firstGroup =
      followUpsField !== undefined && "options" in followUpsField
        ? followUpsField.options?.[0]
        : undefined;

    const valueNames =
      firstGroup !== undefined && "values" in firstGroup
        ? firstGroup.values.map((field) => field.name)
        : [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return { data: { results: [], valid: true } };
      },
      parameters: {
        additionalFields: {
          followUps: {
            item: [
              {
                mediaMeta: JSON.stringify([
                  { mimeType: "image/png", sizeBytes: 2048 },
                ]),
                text: "Thread reply",
              },
            ],
          },
        },
        platforms: ["x"],
        text: "Thread lead",
      },
    });

    await postResource.execute(ctx, "validate", 0, {});

    expect(valueNames).toStrictEqual(["mediaMeta", "text"]);
    expect(requests[0]?.body).toMatchObject({
      parts: [
        { text: "Thread lead" },
        {
          media: [{ mimeType: "image/png", sizeBytes: 2048 }],
          text: "Thread reply",
        },
      ],
    });
  });
});
