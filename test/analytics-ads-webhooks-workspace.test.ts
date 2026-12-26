import type { IDataObject, IHttpRequestOptions } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { adResource } from "../nodes/Peal/actions/ad/index.js";
import { analyticsResource } from "../nodes/Peal/actions/analytics/index.js";
import { webhookResource } from "../nodes/Peal/actions/webhook/index.js";
import { workspaceResource } from "../nodes/Peal/actions/workspace/index.js";
import { asText, isRecord } from "../nodes/Peal/transport/parse.js";
import { makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

describe("analytics resource", () => {
  it("paginates organic account metrics with filters", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          body: {
            data: [
              {
                connectionId: "conn_1",
                followersCount: 1200,
                platform: "linkedin",
              },
            ],
            pagination: { hasMore: false, nextCursor: null },
          },
          statusCode: 200,
        };
      },
      parameters: {
        filters: {
          connectionId: "conn_1",
          platform: "linkedin",
          profileId: "prof_1",
        },
        limit: 25,
        returnAll: false,
      },
    });

    const result = await analyticsResource.execute(
      ctx,
      "getAccountMetrics",
      0,
      {}
    );

    expect(result).toStrictEqual([
      { connectionId: "conn_1", followersCount: 1200, platform: "linkedin" },
    ]);
    expect(requests[0]?.url).toBe(
      "https://api.peal.social/v1/analytics/accounts"
    );
    expect(requests[0]?.qs).toStrictEqual({
      connectionId: "conn_1",
      limit: 25,
      platform: "linkedin",
      profileId: "prof_1",
    });
  });

  it("paginates paid ad metrics across cursors when returnAll is enabled", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        if (requests.length === 1) {
          return {
            body: {
              data: [{ adAccountId: "act_1", campaignId: "cmp_1" }],
              pagination: { hasMore: true, nextCursor: "cur_ads_2" },
            },
            statusCode: 200,
          };
        }

        return {
          body: {
            data: [{ adAccountId: "act_1", campaignId: "cmp_2" }],
            pagination: { hasMore: false, nextCursor: null },
          },
          statusCode: 200,
        };
      },
      parameters: {
        filters: {
          adAccountId: "act_1",
          network: "meta",
          profileId: "prof_1",
        },
        returnAll: true,
      },
    });

    const result = await analyticsResource.execute(ctx, "getAdMetrics", 0, {});

    expect(result).toStrictEqual([
      { adAccountId: "act_1", campaignId: "cmp_1" },
      { adAccountId: "act_1", campaignId: "cmp_2" },
    ]);
    expect(requests.map((req) => req.qs)).toStrictEqual([
      {
        adAccountId: "act_1",
        limit: 100,
        network: "meta",
        profileId: "prof_1",
      },
      {
        adAccountId: "act_1",
        cursor: "cur_ads_2",
        limit: 100,
        network: "meta",
        profileId: "prof_1",
      },
    ]);
  });

  it("fetches analytics delta with filters and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            cursor: "cur_1",
            hasMore: false,
            nextCursor: "cur_2",
            organicAccounts: [],
            organicPosts: [{ postId: "post_1" }],
            paidAds: [],
            paidAdsIncluded: true,
          },
        };
      },
      parameters: {
        filters: {
          adAccountId: "act_9",
          connectionId: "conn_9",
          limit: 40,
          profileId: "prof_9",
          since: "2026-01-01T00:00:00Z",
        },
      },
    });

    const result = await analyticsResource.execute(ctx, "getDelta", 0, {});

    expect(requests[0]?.url).toBe("https://api.peal.social/v1/analytics/delta");
    expect(requests[0]?.qs).toStrictEqual({
      adAccountId: "act_9",
      connectionId: "conn_9",
      limit: 40,
      profileId: "prof_9",
      since: "2026-01-01T00:00:00Z",
    });
    expect(result).toStrictEqual({
      cursor: "cur_1",
      hasMore: false,
      nextCursor: "cur_2",
      organicAccounts: [],
      organicPosts: [{ postId: "post_1" }],
      paidAds: [],
      paidAdsIncluded: true,
    });
  });

  it("returns post metrics normally and handles 202 backfillPending without throwing", async () => {
    const okCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: () => ({
        body: {
          backfillPending: false,
          data: [{ platform: "x", postId: "post_42", views: 900 }],
          pagination: { hasMore: false, nextCursor: null },
        },
        statusCode: 200,
      }),
      parameters: {
        filters: { platform: "x" },
        limit: 10,
        returnAll: false,
      },
    });

    const pendingCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: () => ({
        body: {
          backfillJobId: "job_sync_7",
          backfillPending: true,
          estimatedReadyInSeconds: 30,
        },
        statusCode: 202,
      }),
      parameters: {
        filters: {},
        limit: 50,
        returnAll: false,
      },
    });

    const okResult = await analyticsResource.execute(
      okCtx,
      "getPostMetrics",
      0,
      {}
    );

    const pendingResult = await analyticsResource.execute(
      pendingCtx,
      "getPostMetrics",
      0,
      {}
    );

    expect(okResult).toStrictEqual([
      { platform: "x", postId: "post_42", views: 900 },
    ]);
    expect(pendingResult).toStrictEqual([
      {
        backfillJobId: "job_sync_7",
        backfillPending: true,
        estimatedReadyInSeconds: 30,
        statusCode: 202,
      },
    ]);
  });

  it("supports Organic Only and Organic and Paid workspace analytics views including null views", async () => {
    const urls: string[] = [];

    const makeCtx = (scope: string, response: IDataObject | null) =>
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: (_cred, opts) => {
          urls.push(opts.url);

          return response;
        },
        parameters: { scope },
      });

    const organicNull = await analyticsResource.execute(
      makeCtx("organic", null),
      "getWorkspaceSummary",
      0,
      {}
    );

    const combinedNull = await analyticsResource.execute(
      makeCtx("organicAndPaid", null),
      "getWorkspaceSummary",
      0,
      {}
    );

    const combinedPopulated = await analyticsResource.execute(
      makeCtx("organicAndPaid", {
        organicPosts: {
          post_1: { impressions: 500, platform: "linkedin", postId: "post_1" },
        },
        paidCampaigns: {
          cmp_1: {
            adAccountId: "act_1",
            campaignId: "cmp_1",
            network: "meta",
            spendCents: 2500,
          },
        },
      }),
      "getWorkspaceSummary",
      0,
      {}
    );

    expect(urls).toStrictEqual([
      "https://api.peal.social/v1/WorkspaceOrganicAnalytics/ws_synthetic_1",
      "https://api.peal.social/v1/WorkspaceAnalytics/ws_synthetic_1",
      "https://api.peal.social/v1/WorkspaceAnalytics/ws_synthetic_1",
    ]);
    expect(organicNull).toStrictEqual({ organicPosts: [] });
    expect(combinedNull).toStrictEqual({ organicPosts: [], paidCampaigns: [] });
    expect(combinedPopulated).toStrictEqual({
      organicPosts: [
        {
          impressions: 500,
          metricKey: "post_1",
          platform: "linkedin",
          postId: "post_1",
        },
      ],
      paidCampaigns: [
        {
          adAccountId: "act_1",
          campaignId: "cmp_1",
          network: "meta",
          spendCents: 2500,
        },
      ],
    });
  });
});

describe("ad resource", () => {
  it("reads WorkspaceAds with include modes, output modes, and null view coalescing", async () => {
    const sampleView = {
      accounts: {
        act_1: {
          currency: "USD",
          currentMonthSpendCents: 12_000,
          displayName: "Northstar Meta",
          extraField: "ignored",
          network: "meta",
          status: "writesApproved",
        },
      },
      proposals: {
        prop_1: {
          adAccountId: "act_1",
          currentValue: "5000",
          field: "daily_budget",
          kind: "updateBudget",
          network: "meta",
          proposedValue: "6000",
          rationale: "Scale top performer",
          status: "pendingApproval",
          targetRef: "camp_1",
        },
      },
    };

    const nullBoth = await adResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => null,
        parameters: { include: "both", outputMode: "raw" },
      }),
      "getAccountsAndProposals",
      0,
      {}
    );

    const accountsSimplified = await adResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => sampleView,
        parameters: { include: "accounts", outputMode: "simplified" },
      }),
      "getAccountsAndProposals",
      0,
      {}
    );

    const proposalsSelected = await adResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => sampleView,
        parameters: {
          include: "proposals",
          outputMode: "selectedFields",
          selectedFields: ["kind", "status"],
        },
      }),
      "getAccountsAndProposals",
      0,
      {}
    );

    expect(nullBoth).toStrictEqual({ accounts: [], proposals: [] });
    expect(accountsSimplified).toStrictEqual([
      {
        adAccountId: "act_1",
        currency: "USD",
        currentMonthSpendCents: 12_000,
        displayName: "Northstar Meta",
        network: "meta",
        status: "writesApproved",
      },
    ]);
    expect(proposalsSelected).toStrictEqual([
      { kind: "updateBudget", proposalId: "prop_1", status: "pendingApproval" },
    ]);
  });

  it("retrieves a single Change Sheet by resourceLocator ID and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            adAccountId: "act_1",
            id: "cs_99",
            status: "pendingApproval",
          },
        };
      },
      parameters: {
        changeSheetId: { mode: "id", value: "cs_99" },
      },
    });

    const result = await adResource.execute(ctx, "getChangeSheet", 0, {});

    expect(requests[0]?.url).toBe(
      "https://api.peal.social/v1/ads/change-sheets/cs_99"
    );
    expect(result).toStrictEqual({
      adAccountId: "act_1",
      id: "cs_99",
      status: "pendingApproval",
    });
  });

  it("proposes a Change Sheet with Idempotency-Key header and budget minor units", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            id: "cs_new_1",
            status: "pendingApproval",
          },
        };
      },
      parameters: {
        adAccountId: { mode: "list", value: "act_meta_1" },
        additionalFields: {
          currentDailyBudgetMinorUnits: 5000,
          idempotencyKey: "retry-1",
          proposedDailyBudgetMinorUnits: 6000,
        },
        currency: "EUR",
        currentValue: "5000",
        field: "daily_budget",
        kind: "updateBudget",
        network: "meta",
        proposedValue: "6000",
        rationale: "Increase daily spend by 20% after strong ROAS",
        targetRef: "campaign_77",
      },
    });

    const result = await adResource.execute(ctx, "proposeChangeSheet", 0, {});

    expect(requests[0]?.url).toBe(
      "https://api.peal.social/v1/ads/change-sheets"
    );
    expect(requests[0]?.headers).toMatchObject({
      "Idempotency-Key": "retry-1",
    });
    expect(requests[0]?.body).toStrictEqual({
      adAccountId: "act_meta_1",
      currency: "EUR",
      currentDailyBudgetMinorUnits: 5000,
      currentValue: "5000",
      field: "daily_budget",
      kind: "updateBudget",
      network: "meta",
      proposedDailyBudgetMinorUnits: 6000,
      proposedValue: "6000",
      rationale: "Increase daily spend by 20% after strong ROAS",
      targetRef: "campaign_77",
    });
    expect(result).toStrictEqual({
      id: "cs_new_1",
      status: "pendingApproval",
    });
  });

  it("proposes a linked ad change via POST /v1/ProposeAdChange with linkedPostId and campaignId", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          commits: [],
          reply: { proposalId: "prop_generated" },
          stream: "ws_synthetic_1",
          version: 4,
        };
      },
      parameters: {
        adAccountId: { mode: "id", value: "act_meta_1" },
        additionalFields: {
          commandId: "cmd_synthetic_ad_1",
          consistency: "strong",
        },
        campaignId: "cmp_launch_1",
        currentValue: "none",
        estimatedDailySpendDeltaCents: 2500,
        field: "boost_budget",
        kind: "boostOrganicPost",
        linkedPostId: { mode: "list", value: "post_hero_1" },
        network: "meta",
        proposedDailyBudgetCents: 2500,
        proposedValue: "2500",
        rationale: "Boost top organic launch announcement",
        targetRef: "ig_media_123",
      },
    });

    const result = await adResource.execute(
      ctx,
      "proposeLinkedAdChange",
      0,
      {}
    );

    expect(requests[0]?.url).toBe("https://api.peal.social/v1/ProposeAdChange");
    expect(requests[0]?.body).toMatchObject({
      commandId: "cmd_synthetic_ad_1",
      consistency: "strong",
      input: {
        adAccountId: "act_meta_1",
        campaignId: "cmp_launch_1",
        currentValue: "none",
        estimatedDailySpendDeltaCents: 2500,
        field: "boost_budget",
        kind: "boostOrganicPost",
        linkedPostId: "post_hero_1",
        network: "meta",
        proposedDailyBudgetCents: 2500,
        proposedValue: "2500",
        rationale: "Boost top organic launch announcement",
        targetRef: "ig_media_123",
        workspaceId: "ws_synthetic_1",
      },
    });
    const sentBody = requests[0]?.body;
    const sentInput = isRecord(sentBody) ? sentBody.input : undefined;

    const sentProposalId = isRecord(sentInput)
      ? asText(sentInput.proposalId)
      : undefined;

    expect(sentProposalId).toMatch(/^prop_[a-f0-9]{32}$/u);
    expect(result).toMatchObject({ reply: { proposalId: "prop_generated" } });
  });

  it("coerces empty campaignId and linkedPostId to null in proposeLinkedAdChange", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return { reply: { proposalId: "prop_custom_1" }, version: 1 };
      },
      parameters: {
        adAccountId: "act_google_1",
        additionalFields: { proposalId: "prop_custom_1" },
        campaignId: "",
        currentValue: "ACTIVE",
        estimatedDailySpendDeltaCents: -1000,
        field: "status",
        kind: "pauseCampaign",
        linkedPostId: { mode: "list", value: "" },
        network: "google",
        proposedDailyBudgetCents: 0,
        proposedValue: "PAUSED",
        rationale: "Pause underperforming campaign",
        targetRef: "g_camp_8",
      },
    });

    await adResource.execute(ctx, "proposeLinkedAdChange", 0, {});

    expect(requests[0]?.body).toMatchObject({
      input: {
        campaignId: null,
        linkedPostId: null,
        proposalId: "prop_custom_1",
      },
    });
  });
});

describe("webhook resource", () => {
  it("lists webhook endpoints with limit, outputMode, and null view coalescing", async () => {
    const nullResult = await webhookResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => null,
        parameters: { limit: 50, outputMode: "raw", returnAll: false },
      }),
      "getMany",
      0,
      {}
    );

    const limitedSelected = await webhookResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          endpoints: {
            whe_1: {
              createdAt: "2026-01-01T00:00:00Z",
              events: ["post.published"],
              url: "https://hooks.example.test/one",
            },
            whe_2: {
              createdAt: "2026-01-02T00:00:00Z",
              events: ["post.failed"],
              url: "https://hooks.example.test/two",
            },
          },
        }),
        parameters: {
          limit: 1,
          outputMode: "selectedFields",
          returnAll: false,
          selectedFields: ["url"],
        },
      }),
      "getMany",
      0,
      {}
    );

    const simplifiedAll = await webhookResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          endpoints: {
            whe_1: {
              createdAt: "2026-01-01T00:00:00Z",
              events: ["post.published"],
              url: "https://hooks.example.test/one",
            },
          },
        }),
        parameters: { outputMode: "simplified", returnAll: true },
      }),
      "getMany",
      0,
      {}
    );

    expect(nullResult).toStrictEqual([]);
    expect(limitedSelected).toStrictEqual([
      { endpointId: "whe_1", url: "https://hooks.example.test/one" },
    ]);
    expect(simplifiedAll).toStrictEqual([
      {
        endpointId: "whe_1",
        events: ["post.published"],
        url: "https://hooks.example.test/one",
      },
    ]);
  });

  it("replays a failed webhook delivery and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            deliveryId: "whd_404",
            endpointId: "whe_1",
            replayedAt: "2026-02-01T10:00:00Z",
            status: "queued",
          },
        };
      },
      parameters: {
        deliveryId: "whd_404",
        endpointId: { mode: "list", value: "whe_1" },
      },
    });

    const result = await webhookResource.execute(ctx, "replayDelivery", 0, {});

    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.url).toBe(
      "https://api.peal.social/v1/webhooks/endpoints/whe_1/deliveries/whd_404/replay"
    );
    expect(result).toStrictEqual({
      deliveryId: "whd_404",
      endpointId: "whe_1",
      replayedAt: "2026-02-01T10:00:00Z",
      status: "queued",
    });
  });

  it("sends a test webhook event with optional eventType and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            deliveryId: "whd_test_1",
            endpointId: "whe_1",
            eventType: "post.published",
            status: "delivered",
            statusCode: 200,
          },
        };
      },
      parameters: {
        additionalFields: { eventType: "post.published" },
        endpointId: { mode: "id", value: "whe_1" },
      },
    });

    const result = await webhookResource.execute(ctx, "sendTest", 0, {});

    expect(requests[0]?.url).toBe(
      "https://api.peal.social/v1/webhooks/endpoints/whe_1/test"
    );
    expect(requests[0]?.body).toStrictEqual({ eventType: "post.published" });
    expect(result).toStrictEqual({
      deliveryId: "whd_test_1",
      endpointId: "whe_1",
      eventType: "post.published",
      status: "delivered",
      statusCode: 200,
    });
  });
});

describe("workspace resource", () => {
  it("fetches capabilities and usage from REST endpoints and unwraps data", async () => {
    const urls: string[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        urls.push(opts.url);

        if (opts.url.endsWith("/v1/capabilities")) {
          return { data: { mode: "cloud", posthogConfigured: false } };
        }

        return {
          data: {
            accountsConnected: 4,
            planTier: "pro",
            workspaceId: "ws_synthetic_1",
          },
        };
      },
    });

    const caps = await workspaceResource.execute(ctx, "getCapabilities", 0, {});
    const usage = await workspaceResource.execute(ctx, "getUsage", 0, {});

    expect(urls).toStrictEqual([
      "https://api.peal.social/v1/capabilities",
      "https://api.peal.social/v1/usage",
    ]);
    expect(caps).toStrictEqual({ mode: "cloud", posthogConfigured: false });
    expect(usage).toStrictEqual({
      accountsConnected: 4,
      planTier: "pro",
      workspaceId: "ws_synthetic_1",
    });
  });

  it("fetches WorkspaceEntitlements and coalesces null view cleanly", async () => {
    const populated = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          billingEnabled: true,
          closed: false,
          tier: "agency",
        }),
      }),
      "getEntitlements",
      0,
      {}
    );

    const empty = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => null,
      }),
      "getEntitlements",
      0,
      {}
    );

    expect(populated).toStrictEqual({
      billingEnabled: true,
      closed: false,
      tier: "agency",
    });
    expect(empty).toStrictEqual({});
  });

  it("fetches WorkspaceKeys and coalesces null view to empty apiKeys and oauthClients", async () => {
    const populated = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          apiKeys: {
            key_1: {
              label: "Automation",
              prefix: "peal_sk_syn",
              scopes: ["workspace:read"],
            },
          },
          oauthClients: {
            app_1: {
              clientId: "app_1",
              clientName: "Workflow App",
              scopes: ["workspace:publish"],
            },
          },
        }),
      }),
      "getKeys",
      0,
      {}
    );

    const empty = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => null,
      }),
      "getKeys",
      0,
      {}
    );

    expect(populated).toStrictEqual({
      apiKeys: [
        {
          keyId: "key_1",
          label: "Automation",
          prefix: "peal_sk_syn",
          scopes: ["workspace:read"],
        },
      ],
      oauthClients: [
        {
          clientId: "app_1",
          clientName: "Workflow App",
          consentId: "app_1",
          scopes: ["workspace:publish"],
        },
      ],
    });
    expect(empty).toStrictEqual({ apiKeys: [], oauthClients: [] });
  });

  it("fetches WorkspaceMembers role map + invitations and coalesces null view", async () => {
    const populated = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => ({
          erased: false,
          invitations: {
            inv_1: { email: "editor@example.test", role: "editor" },
          },
          members: {
            usr_1: "owner",
            usr_2: "approver",
          },
          name: "Northstar",
          slug: "northstar",
          timeZone: "UTC",
        }),
      }),
      "getMembers",
      0,
      {}
    );

    const empty = await workspaceResource.execute(
      makeMockExecuteContext({
        credentials: WS_CREDS,
        onAuthRequest: () => null,
      }),
      "getMembers",
      0,
      {}
    );

    expect(populated).toStrictEqual({
      erased: false,
      invitations: [
        {
          email: "editor@example.test",
          invitationId: "inv_1",
          role: "editor",
        },
      ],
      members: [
        { role: "owner", userId: "usr_1" },
        { role: "approver", userId: "usr_2" },
      ],
      name: "Northstar",
      slug: "northstar",
      timeZone: "UTC",
    });
    expect(empty).toStrictEqual({ invitations: [], members: [] });
  });

  it("rejects unsupported operations across all four resource modules", async () => {
    const ctx = makeMockExecuteContext({ credentials: WS_CREDS });

    await expect(
      analyticsResource.execute(ctx, "unknownOp", 0, {})
    ).rejects.toThrow(/Unsupported analytics operation/u);
    await expect(adResource.execute(ctx, "unknownOp", 0, {})).rejects.toThrow(
      /Unsupported ad operation/u
    );
    await expect(
      webhookResource.execute(ctx, "unknownOp", 0, {})
    ).rejects.toThrow(/Unsupported webhook operation/u);
    await expect(
      workspaceResource.execute(ctx, "unknownOp", 0, {})
    ).rejects.toThrow(/Unsupported workspace operation/u);
  });
});
