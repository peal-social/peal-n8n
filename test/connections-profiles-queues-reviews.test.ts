import type { IHttpRequestOptions } from "n8n-workflow";
import { NodeOperationError } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { connectionResource } from "../nodes/Peal/actions/connection/index.js";
import { profileResource } from "../nodes/Peal/actions/profile/index.js";
import { queueResource } from "../nodes/Peal/actions/queue/index.js";
import { reviewResource } from "../nodes/Peal/actions/review/index.js";
import type { ResourceActionModule } from "../nodes/Peal/actions/types.js";
import { asDataObject, asText } from "../nodes/Peal/transport/parse.js";
import { makeMockExecuteContext } from "./helpers.js";

const WORKSPACE_CREDENTIALS = {
  apiKey: "peal_sk_synthetic_owner",
  server: "https://api.peal.social",
  workspaceId: "ws_northstar",
};

describe("Connection resource", () => {
  it("connectBluesky sends handle, app password, and optional fields and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            credentialsMode: "app_password",
            externalAccountId: "did:plc:northstar",
            handle: "northstar.bsky.social",
            id: "soc_bsky_1",
            platform: "bluesky",
            profileId: "prof_1",
            serviceUrl: "https://bsky.social",
            status: "active",
          },
        };
      },
      parameters: {
        additionalFields: {
          profileId: "prof_1",
          serviceUrl: "https://bsky.social",
        },
        appPassword: "synthetic-app-password",
        identifier: "northstar.bsky.social",
      },
    });

    const result = await connectionResource.execute(
      ctx,
      "connectBluesky",
      0,
      {}
    );

    const [req] = requests;

    expect({
      body: req?.body,
      method: req?.method,
      resultId: Array.isArray(result) ? undefined : result.id,
      url: req?.url,
    }).toStrictEqual({
      body: {
        appPassword: "synthetic-app-password",
        identifier: "northstar.bsky.social",
        profileId: "prof_1",
        serviceUrl: "https://bsky.social",
      },
      method: "POST",
      resultId: "soc_bsky_1",
      url: "https://api.peal.social/v1/connections/bluesky/app-password",
    });
  });

  it("connectBluesky rejects empty identifier or appPassword with NodeOperationError", async () => {
    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: {},
        appPassword: "",
        identifier: "northstar.bsky.social",
      },
    });

    await expect(
      connectionResource.execute(ctx, "connectBluesky", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });

  it("createConnectSession posts payload with Idempotency-Key header and parsed scopes", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            connectUrl: "https://app.peal.social/connect/tok_1",
            id: "cs_1",
            platform: "linkedin",
            profileId: "prof_42",
            status: "pending",
          },
        };
      },
      parameters: {
        additionalFields: {
          credentialsMode: "byo_credentials",
          headless: true,
          idempotencyKey: "idem_cs_42",
          scopes: "r_liteprofile, w_member_social , ",
          ttlSeconds: 1800,
        },
        platform: "linkedin",
        profileId: { mode: "id", value: "prof_42" },
        redirectUrl: "https://app.example.test/cb",
      },
    });

    const result = await connectionResource.execute(
      ctx,
      "createConnectSession",
      0,
      {}
    );

    const [req] = requests;

    expect({
      body: req?.body,
      idempotencyHeader: req?.headers?.["Idempotency-Key"],
      method: req?.method,
      sessionId: Array.isArray(result) ? undefined : result.id,
      url: req?.url,
    }).toStrictEqual({
      body: {
        credentialsMode: "byo_credentials",
        headless: true,
        platform: "linkedin",
        profileId: "prof_42",
        redirectUrl: "https://app.example.test/cb",
        scopes: ["r_liteprofile", "w_member_social"],
        ttlSeconds: 1800,
      },
      idempotencyHeader: "idem_cs_42",
      method: "POST",
      sessionId: "cs_1",
      url: "https://api.peal.social/v1/connect-sessions",
    });
  });

  it("finalizeConnectSession sends trimmed selectedAccountIds and validates non-empty input", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            id: "cs_1",
            selectedAccountIds: ["ext_1", "ext_2"],
            status: "completed",
          },
        };
      },
      parameters: {
        selectedAccountIds: " ext_1 , ext_2 ",
        sessionId: "cs_1",
      },
    });

    const result = await connectionResource.execute(
      ctx,
      "finalizeConnectSession",
      0,
      {}
    );

    const emptyCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: { selectedAccountIds: " , ", sessionId: "cs_1" },
    });

    const [req] = requests;

    expect({
      body: req?.body,
      status: Array.isArray(result) ? undefined : result.status,
      url: req?.url,
    }).toStrictEqual({
      body: { selectedAccountIds: ["ext_1", "ext_2"] },
      status: "completed",
      url: "https://api.peal.social/v1/connect-sessions/cs_1/finalize",
    });

    await expect(
      connectionResource.execute(emptyCtx, "finalizeConnectSession", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });

  it("getConnectSession retrieves a session by ID and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            id: "cs_99",
            platform: "instagram",
            status: "awaiting_selection",
          },
        };
      },
      parameters: {
        sessionId: "cs_99",
      },
    });

    const result = await connectionResource.execute(
      ctx,
      "getConnectSession",
      0,
      {}
    );

    expect({
      method: requests[0]?.method,
      result,
      url: requests[0]?.url,
    }).toStrictEqual({
      method: "GET",
      result: {
        id: "cs_99",
        platform: "instagram",
        status: "awaiting_selection",
      },
      url: "https://api.peal.social/v1/connect-sessions/cs_99",
    });
  });

  it("get finds a connection in WorkspaceConnections and errors cleanly on null view or missing ID", async () => {
    const foundCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => ({
        connectLinks: {},
        connections: {
          soc_li_1: {
            displayName: "Northstar LinkedIn",
            handle: "@northstar",
            paused: false,
            platform: "linkedin",
            profileId: "prof_1",
            status: "active",
            tokenExpiresAt: null,
            xAnalyticsOptIn: false,
          },
        },
      }),
      parameters: {
        socialAccountId: { mode: "list", value: "soc_li_1" },
      },
    });

    const nullViewCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => null,
      parameters: {
        socialAccountId: { mode: "id", value: "soc_missing" },
      },
    });

    const found = await connectionResource.execute(foundCtx, "get", 0, {});

    expect(found).toMatchObject({
      displayName: "Northstar LinkedIn",
      platform: "linkedin",
      socialAccountId: "soc_li_1",
    });

    await expect(
      connectionResource.execute(nullViewCtx, "get", 0, {})
    ).rejects.toThrow(/soc_missing/u);
  });

  it("getMany handles null view, applies filters, limit, and output modes", async () => {
    const nullCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => null,
      parameters: {
        filters: {},
        limit: 50,
        outputMode: "simplified",
        returnAll: false,
      },
    });

    const viewBody = {
      connectLinks: {},
      connections: {
        soc_1: {
          displayName: "Northstar LI",
          handle: "@northstar",
          paused: false,
          platform: "linkedin",
          profileId: "prof_1",
          status: "active",
          tokenExpiresAt: null,
          xAnalyticsOptIn: false,
        },
        soc_2: {
          displayName: "Northstar X",
          handle: "@northstar_x",
          paused: true,
          platform: "x",
          profileId: "prof_2",
          status: "needsReconnect",
          tokenExpiresAt: null,
          xAnalyticsOptIn: true,
        },
      },
    };

    const filteredCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => viewBody,
      parameters: {
        filters: {
          platform: "x",
          profileId: "prof_2",
          status: "needsReconnect",
        },
        limit: 10,
        outputMode: "selectedFields",
        returnAll: false,
        selectedFields: ["handle", "xAnalyticsOptIn"],
      },
    });

    const empty = await connectionResource.execute(nullCtx, "getMany", 0, {});

    const filtered = await connectionResource.execute(
      filteredCtx,
      "getMany",
      0,
      {}
    );

    expect({ empty, filtered }).toStrictEqual({
      empty: [],
      filtered: [
        {
          handle: "@northstar_x",
          socialAccountId: "soc_2",
          xAnalyticsOptIn: true,
        },
      ],
    });
  });
});

describe("Profile resource", () => {
  it("create posts externalId, displayName, parsed JSON metadata, timeZone, and Idempotency-Key", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            createdAt: "2026-12-01T00:00:00.000Z",
            displayName: "Northstar Co",
            externalId: "cust_42",
            id: "prof_42",
            metadata: { tier: "enterprise" },
            organizationId: "ws_northstar",
            timeZone: "Europe/Paris",
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        };
      },
      parameters: {
        additionalFields: {
          idempotencyKey: "idem_prof_42",
          metadata: '{"tier":"enterprise"}',
          timeZone: "Europe/Paris",
        },
        displayName: "Northstar Co",
        externalId: "cust_42",
      },
    });

    const result = await profileResource.execute(ctx, "create", 0, {});
    const [req] = requests;

    expect({
      body: req?.body,
      idempotencyHeader: req?.headers?.["Idempotency-Key"],
      method: req?.method,
      profileId: Array.isArray(result) ? undefined : result.id,
      url: req?.url,
    }).toStrictEqual({
      body: {
        displayName: "Northstar Co",
        externalId: "cust_42",
        metadata: { tier: "enterprise" },
        timeZone: "Europe/Paris",
      },
      idempotencyHeader: "idem_prof_42",
      method: "POST",
      profileId: "prof_42",
      url: "https://api.peal.social/v1/profiles",
    });
  });

  it("create rejects malformed or non-object JSON metadata with NodeOperationError", async () => {
    const badJsonCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: { metadata: "{not-json" },
        displayName: "Northstar Co",
        externalId: "cust_42",
      },
    });

    const arrayJsonCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: { metadata: '["a","b"]' },
        displayName: "Northstar Co",
        externalId: "cust_42",
      },
    });

    await expect(
      profileResource.execute(badJsonCtx, "create", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);

    await expect(
      profileResource.execute(arrayJsonCtx, "create", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });

  it("upsert sends PUT /v1/profiles/by-external/{externalId} and merges created flag", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          created: true,
          data: {
            displayName: "Northstar Co",
            externalId: "cust/42",
            id: "prof_42",
            metadata: { plan: "scale" },
            timeZone: "UTC",
          },
        };
      },
      parameters: {
        additionalFields: {
          metadata: { plan: "scale" },
          timeZone: "UTC",
        },
        displayName: "Northstar Co",
        externalId: "cust/42",
      },
    });

    const result = await profileResource.execute(ctx, "upsert", 0, {});

    expect({
      body: requests[0]?.body,
      method: requests[0]?.method,
      result,
      url: requests[0]?.url,
    }).toStrictEqual({
      body: {
        displayName: "Northstar Co",
        metadata: { plan: "scale" },
        timeZone: "UTC",
      },
      method: "PUT",
      result: {
        created: true,
        displayName: "Northstar Co",
        externalId: "cust/42",
        id: "prof_42",
        metadata: { plan: "scale" },
        timeZone: "UTC",
      },
      url: "https://api.peal.social/v1/profiles/by-external/cust%2F42",
    });
  });

  it("get retrieves a profile by resourceLocator ID and unwraps data", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          data: {
            displayName: "Northstar Co",
            externalId: "cust_42",
            id: "prof_42",
          },
        };
      },
      parameters: {
        profileId: { mode: "list", value: "prof_42" },
      },
    });

    const result = await profileResource.execute(ctx, "get", 0, {});

    expect({
      method: requests[0]?.method,
      result,
      url: requests[0]?.url,
    }).toStrictEqual({
      method: "GET",
      result: {
        displayName: "Northstar Co",
        externalId: "cust_42",
        id: "prof_42",
      },
      url: "https://api.peal.social/v1/profiles/prof_42",
    });
  });

  it("getMany paginates GET /v1/profiles across cursors and passes externalId filter", async () => {
    const seenQs: (IHttpRequestOptions["qs"] | undefined)[] = [];
    let call = 0;

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        seenQs.push(opts.qs);
        call += 1;

        if (call === 1) {
          return {
            body: {
              data: [
                {
                  createdAt: "2026-12-01T00:00:00.000Z",
                  displayName: "Alpha",
                  externalId: "ext_a",
                  id: "prof_1",
                  metadata: {},
                  organizationId: "ws_northstar",
                  timeZone: "UTC",
                  updatedAt: "2026-12-01T00:00:00.000Z",
                },
              ],
              pagination: { hasMore: true, nextCursor: "cur_2" },
            },
            statusCode: 200,
          };
        }

        return {
          body: {
            data: [
              {
                createdAt: "2026-12-02T00:00:00.000Z",
                displayName: "Beta",
                externalId: "ext_a",
                id: "prof_2",
                metadata: {},
                organizationId: "ws_northstar",
                timeZone: "America/New_York",
                updatedAt: "2026-12-02T00:00:00.000Z",
              },
            ],
            pagination: { hasMore: false, nextCursor: null },
          },
          statusCode: 200,
        };
      },
      parameters: {
        filters: { externalId: "ext_a" },
        limit: 50,
        outputMode: "simplified",
        returnAll: true,
      },
    });

    const result = await profileResource.execute(ctx, "getMany", 0, {});

    expect({ result, seenQs }).toStrictEqual({
      result: [
        {
          displayName: "Alpha",
          externalId: "ext_a",
          id: "prof_1",
          timeZone: "UTC",
          updatedAt: "2026-12-01T00:00:00.000Z",
        },
        {
          displayName: "Beta",
          externalId: "ext_a",
          id: "prof_2",
          timeZone: "America/New_York",
          updatedAt: "2026-12-02T00:00:00.000Z",
        },
      ],
      seenQs: [
        { externalId: "ext_a", limit: 100 },
        { cursor: "cur_2", externalId: "ext_a", limit: 100 },
      ],
    });
  });
});

describe("Queue resource", () => {
  it("configureSlots sends ConfigureQueueSlots command falling back to workflow timezone", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          commits: [],
          reply: null,
          stream: "queue:ws_northstar",
          version: 3,
        };
      },
      parameters: {
        additionalFields: {
          commandId: "cmd_queue_1",
          consistency: "strong",
        },
        slots: {
          slot: [
            { dayOfWeek: 1, hour: 9, minute: 30 },
            { dayOfWeek: 5, hour: 16, minute: 0 },
          ],
        },
        timeZone: "",
      },
      timezone: "Europe/Berlin",
    });

    const result = await queueResource.execute(ctx, "configureSlots", 0, {});

    expect({
      body: requests[0]?.body,
      url: requests[0]?.url,
      version: Array.isArray(result) ? undefined : result.version,
    }).toStrictEqual({
      body: {
        commandId: "cmd_queue_1",
        consistency: "strong",
        input: {
          slots: [
            { dayOfWeek: 1, time: { hour: 9, minute: 30 } },
            { dayOfWeek: 5, time: { hour: 16, minute: 0 } },
          ],
          timeZone: "Europe/Berlin",
          workspaceId: "ws_northstar",
        },
      },
      url: "https://api.peal.social/v1/ConfigureQueueSlots",
      version: 3,
    });
  });

  it("configureSlots rejects out-of-range slot hour with NodeOperationError", async () => {
    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: {},
        slots: {
          slot: [{ dayOfWeek: 1, hour: 25, minute: 0 }],
        },
        timeZone: "UTC",
      },
    });

    await expect(
      queueResource.execute(ctx, "configureSlots", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });

  it("getSlots returns slots and coalesces null WorkspaceQueueSlots view", async () => {
    const nullCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => null,
    });

    const populatedCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => ({
        slots: [{ dayOfWeek: 0, time: { hour: 10, minute: 15 } }],
        timeZone: "America/New_York",
      }),
    });

    const empty = await queueResource.execute(nullCtx, "getSlots", 0, {});

    const populated = await queueResource.execute(
      populatedCtx,
      "getSlots",
      0,
      {}
    );

    expect({ empty, populated }).toStrictEqual({
      empty: { slots: [], timeZone: null },
      populated: {
        slots: [{ dayOfWeek: 0, time: { hour: 10, minute: 15 } }],
        timeZone: "America/New_York",
      },
    });
  });
});

describe("Review resource", () => {
  it("createBatch sends CreateReviewBatch with auto-generated rev_ ID and split postIds", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          commits: [],
          reply: {
            reviewBatchId: "rev_generated",
            reviewUrl: "https://app.peal.social/review/rev_generated",
          },
          stream: "review:ws_northstar",
          version: 1,
        };
      },
      parameters: {
        additionalFields: { consistency: "eventual" },
        expiresAt: "2026-12-30T23:59:59.000Z",
        postIds: "post_1, post_2 , post_3",
        title: "Week of Dec 21",
      },
    });

    const result = await reviewResource.execute(ctx, "createBatch", 0, {});
    const [req] = requests;
    const envelope = asDataObject(req?.body);
    const input = asDataObject(envelope.input);

    expect(req?.url).toBe("https://api.peal.social/v1/CreateReviewBatch");
    expect(asText(input.reviewBatchId)).toMatch(/^rev_[0-9a-f]{32}$/u);
    expect({
      consistency: envelope.consistency,
      expiresAt: input.expiresAt,
      postIds: input.postIds,
      title: input.title,
      workspaceId: input.workspaceId,
    }).toStrictEqual({
      consistency: "eventual",
      expiresAt: "2026-12-30T23:59:59.000Z",
      postIds: ["post_1", "post_2", "post_3"],
      title: "Week of Dec 21",
      workspaceId: "ws_northstar",
    });
    expect(result).toMatchObject({
      reply: {
        reviewUrl: "https://app.peal.social/review/rev_generated",
      },
    });
  });

  it("createBatch rejects empty postIds or more than 100 posts with NodeOperationError", async () => {
    const emptyCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: {},
        expiresAt: "2026-12-30T23:59:59.000Z",
        postIds: " , ",
        title: "Empty batch",
      },
    });

    const oversized = Array.from({ length: 101 }, (_, idx) => `post_${idx}`);

    const tooManyCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      parameters: {
        additionalFields: {},
        expiresAt: "2026-12-30T23:59:59.000Z",
        postIds: oversized.join(","),
        title: "Too many",
      },
    });

    await expect(
      reviewResource.execute(emptyCtx, "createBatch", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);

    await expect(
      reviewResource.execute(tooManyCtx, "createBatch", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });

  it("getMany handles null WorkspaceReviews view and formats output modes", async () => {
    const nullCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => null,
      parameters: {
        limit: 50,
        outputMode: "simplified",
        returnAll: false,
      },
    });

    const populatedCtx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: () => ({
        batches: {
          rev_1: {
            answeredRevisions: { post_1: 0 },
            decidedCount: 1,
            expiresAt: "2026-12-30T23:59:59.000Z",
            postCount: 2,
            status: "open",
            title: "Launch Week",
          },
          rev_2: {
            answeredRevisions: {},
            decidedCount: 0,
            expiresAt: "2026-12-31T23:59:59.000Z",
            postCount: 1,
            status: "revoked",
            title: "Backup Batch",
          },
        },
      }),
      parameters: {
        limit: 1,
        outputMode: "selectedFields",
        returnAll: false,
        selectedFields: ["title", "status"],
      },
    });

    const empty = await reviewResource.execute(nullCtx, "getMany", 0, {});

    const selected = await reviewResource.execute(
      populatedCtx,
      "getMany",
      0,
      {}
    );

    expect({ empty, selected }).toStrictEqual({
      empty: [],
      selected: [
        {
          reviewBatchId: "rev_1",
          status: "open",
          title: "Launch Week",
        },
      ],
    });
  });

  it("revokeBatch sends RevokeReviewBatch command with reviewBatchId and rejects unknown operations", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: WORKSPACE_CREDENTIALS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return {
          commits: [],
          reply: null,
          stream: "review:ws_northstar",
          version: 2,
        };
      },
      parameters: {
        additionalFields: {
          commandId: "cmd_rev_1",
          consistency: "strong",
        },
        reviewBatchId: { mode: "id", value: "rev_1" },
      },
    });

    const result = await reviewResource.execute(ctx, "revokeBatch", 0, {});

    expect({
      body: requests[0]?.body,
      url: requests[0]?.url,
      version: Array.isArray(result) ? undefined : result.version,
    }).toStrictEqual({
      body: {
        commandId: "cmd_rev_1",
        consistency: "strong",
        input: {
          reviewBatchId: "rev_1",
          workspaceId: "ws_northstar",
        },
      },
      url: "https://api.peal.social/v1/RevokeReviewBatch",
      version: 2,
    });

    await expect(
      reviewResource.execute(ctx, "unknownOp", 0, {})
    ).rejects.toBeInstanceOf(NodeOperationError);
  });
});

const countOps = (mod: ResourceActionModule): number => {
  const opProp = mod.description.find((prop) => prop.name === "operation");

  return opProp?.options?.length ?? 0;
};

describe("slice 4 resource metadata invariants", () => {
  it("exposes all 15 operations across Connection, Profile, Queue, and Review", () => {
    expect({
      connection: countOps(connectionResource),
      profile: countOps(profileResource),
      queue: countOps(queueResource),
      review: countOps(reviewResource),
    }).toStrictEqual({
      connection: 6,
      profile: 4,
      queue: 2,
      review: 3,
    });
  });
});
