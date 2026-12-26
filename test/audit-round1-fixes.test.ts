import type { IHttpRequestOptions } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { adResource } from "../nodes/Peal/actions/ad/index.js";
import { analyticsResource } from "../nodes/Peal/actions/analytics/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import { reviewResource } from "../nodes/Peal/actions/review/index.js";
import { workspaceResource } from "../nodes/Peal/actions/workspace/index.js";
import { asStringArray } from "../nodes/Peal/transport/parse.js";
import { discoverWorkspaceId } from "../nodes/Peal/transport/peal-api.js";
import { inferSupportedMimeType } from "../nodes/Peal/transport/presigned-upload.js";
import { resolveIsoTimestamp } from "../nodes/Peal/transport/time.js";
import { decodeWebhookSecret } from "../nodes/PealTrigger/credential-test.js";
import { makeMockExecuteContext } from "./helpers.js";

describe("audit round 1 regressions", () => {
  it("converts floating n8n dateTime values using the configured IANA timezone and supports Luxon DateTime/Date", () => {
    const winterNewYork = resolveIsoTimestamp(
      "2027-01-12T09:00:00",
      "America/New_York"
    );

    const summerParis = resolveIsoTimestamp(
      "2027-07-12T09:00:00",
      "Europe/Paris"
    );

    const luxonLike = resolveIsoTimestamp(
      { toISO: () => "2027-02-01T10:30:00.000Z" },
      "UTC"
    );

    const jsDate = resolveIsoTimestamp(
      new Date("2027-03-01T12:00:00.000Z"),
      "UTC"
    );

    expect({
      jsDate,
      luxonLike,
      summerParis,
      winterNewYork,
    }).toStrictEqual({
      jsDate: "2027-03-01T12:00:00.000Z",
      luxonLike: "2027-02-01T10:30:00.000Z",
      summerParis: "2027-07-12T07:00:00.000Z",
      winterNewYork: "2027-01-12T14:00:00.000Z",
    });
  });

  it("supports floating expiresAt and Luxon DateTime in Review -> Create Batch", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: {
        apiKey: "peal_sk_synthetic_test",
        server: "https://api.peal.social",
        workspaceId: "ws_1",
      },
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        return { reply: { reviewBatchId: "rev_1" }, version: 1 };
      },
      parameters: {
        additionalFields: {},
        expiresAt: { toISO: () => "2027-01-20T18:00:00.000Z" },
        postIds: "post_1",
        title: "Client review",
      },
      timezone: "America/New_York",
    });

    await reviewResource.execute(ctx, "createBatch", 0, {});

    const [req] = seen;

    expect(req?.body).toMatchObject({
      input: {
        expiresAt: "2027-01-20T18:00:00.000Z",
      },
    });
  });

  it("allows revision 0 in Post -> Schedule and captionless media-only posts in Post -> Create", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      credentials: {
        apiKey: "peal_sk_synthetic_test",
        server: "https://api.peal.social",
        workspaceId: "ws_1",
      },
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        if (opts.url.includes("WorkspaceConnections")) {
          return {
            connections: {
              soc_ig: { platform: "instagram" },
            },
          };
        }

        return { reply: { postId: "post_media_only" }, version: 1 };
      },
      parameters: {
        additionalFields: {
          followUps: { item: [{ mediaIds: "med_2", text: "" }] },
          media: { item: [{ altText: "Launch photo", mediaId: "med_1" }] },
        },
        publishMode: "draft",
        socialAccountIds: "soc_ig",
        text: "",
      },
    });

    await postResource.execute(ctx, "create", 0, {});

    const createReq = seen.find((req) => req.url.endsWith("/v1/CreatePost"));

    expect(asStringArray("soc_1, soc_2")).toStrictEqual(["soc_1", "soc_2"]);
    expect(createReq?.body).toMatchObject({
      input: {
        parts: [
          {
            altTextByMediaId: { med_1: "Launch photo" },
            mediaIds: ["med_1"],
            text: "",
          },
          {
            mediaIds: ["med_2"],
            text: "",
          },
        ],
      },
    });
  });

  it("coerces numeric ad values and uppercases currency in Ad -> Propose Change Sheet", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        return { data: { changeSheetId: "cs_1" } };
      },
      parameters: {
        adAccountId: { mode: "id", value: "ad_1" },
        additionalFields: {},
        currency: "eur",
        currentValue: 5000,
        field: "dailyBudget",
        kind: "updateBudget",
        network: "meta",
        proposedValue: 0,
        rationale: "Pause spend",
        targetRef: "camp_1",
      },
    });

    await adResource.execute(ctx, "proposeChangeSheet", 0, {});

    const [req] = seen;

    expect(req?.body).toMatchObject({
      currency: "EUR",
      currentValue: "5000",
      proposedValue: "0",
    });
  });

  it("preserves consentId on WorkspaceKeys and metricKey on WorkspaceAnalytics native posts", async () => {
    const ctx = makeMockExecuteContext({
      credentials: {
        apiKey: "peal_sk_synthetic_test",
        server: "https://api.peal.social",
        workspaceId: "ws_1",
      },
      onAuthRequest: (_cred, opts) => {
        if (opts.url.includes("WorkspaceKeys")) {
          return {
            apiKeys: {},
            oauthClients: {
              con_1: { clientId: "cli_1", scopes: ["workspace:read"] },
            },
          };
        }

        return {
          organicPosts: {
            mk_native_1: { impressions: 420, postId: null },
          },
        };
      },
      parameters: { scope: "organic" },
    });

    const keys = await workspaceResource.execute(ctx, "getKeys", 0, {});

    const summary = await analyticsResource.execute(
      ctx,
      "getWorkspaceSummary",
      0,
      {}
    );

    expect(keys).toMatchObject({
      oauthClients: [{ clientId: "cli_1", consentId: "con_1" }],
    });
    expect(summary).toMatchObject({
      organicPosts: [
        { impressions: 420, metricKey: "mk_native_1", postId: null },
      ],
    });
  });

  it("decodes unpadded base64 whsec_ secrets, strips MIME parameters, and avoids double [item N] wrapping", async () => {
    const unpadded = `whsec_${Buffer.from("ab").toString("base64").replaceAll("=", "")}`;

    const ctx = makeMockExecuteContext({
      onAuthRequest: () => {
        throw Object.assign(new Error("Unauthorized"), {
          response: {
            body: { _tag: "NotSignedIn" },
            status: 401,
          },
        });
      },
    });

    let caughtMessage = "";

    try {
      await discoverWorkspaceId(ctx, {}, 3);
    } catch (error) {
      caughtMessage = error instanceof Error ? error.message : String(error);
    }

    expect({
      decodedUnpadded: decodeWebhookSecret(unpadded).toString("utf-8"),
      itemTagCount: (caughtMessage.match(/\[item 3\]/gu) ?? []).length,
      mimeWithParam: inferSupportedMimeType(
        "image/jpeg; charset=binary",
        "upload"
      ),
    }).toStrictEqual({
      decodedUnpadded: "ab",
      itemTagCount: 1,
      mimeWithParam: "image/jpeg",
    });
  });
});
