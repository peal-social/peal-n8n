import type { IHttpRequestOptions } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { postResource } from "../nodes/Peal/actions/post/index.js";
import { profileResource } from "../nodes/Peal/actions/profile/index.js";
import { queueResource } from "../nodes/Peal/actions/queue/index.js";
import { parsePealError } from "../nodes/Peal/transport/errors.js";
import { isValidTimeZone } from "../nodes/Peal/transport/time.js";
import { makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

describe("Audit Round 5 fixes", () => {
  it("matches Peal TimeZone IANA casing and rejects fixed offsets or lowercase names", () => {
    expect({
      canonical: isValidTimeZone("America/New_York"),
      legacyAlias: isValidTimeZone("US/Eastern"),
      lowercase: isValidTimeZone("america/new_york"),
      mixedCase: isValidTimeZone("Etc/utc"),
      offset: isValidTimeZone("+02:00"),
      utc: isValidTimeZone("UTC"),
    }).toStrictEqual({
      canonical: true,
      legacyAlias: true,
      lowercase: false,
      mixedCase: false,
      offset: false,
      utc: true,
    });
  });

  it("rejects invalid Time Zone in Post Create (Publish Now) before calling CreatePost", async () => {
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

        return { ok: true };
      },
      parameters: {
        additionalFields: {},
        publishMode: "now",
        socialAccountIds: ["acc_1"],
        text: "Should not orphan a draft",
        timeZone: "+02:00",
      },
    });

    await expect(postResource.execute(ctx, "create", 0, {})).rejects.toThrow(
      "Invalid Time Zone value"
    );

    expect(
      requests.filter((req) => req.url.includes("CreatePost"))
    ).toStrictEqual([]);
  });

  it("validates IANA Time Zone on Queue Configure Slots and Profile Create/Upsert", async () => {
    const queueCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      parameters: {
        additionalFields: {},
        slots: { slot: [{ dayOfWeek: 1, hour: 9, minute: 0 }] },
        timeZone: "america/new_york",
      },
    });

    const profileCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      parameters: {
        additionalFields: { timeZone: "+02:00" },
        displayName: "Northstar",
        externalId: "ext_tz",
      },
    });

    await expect(
      queueResource.execute(queueCtx, "configureSlots", 0, {})
    ).rejects.toThrow("Invalid Time Zone value");

    await expect(
      profileResource.execute(profileCtx, "create", 0, {})
    ).rejects.toThrow("Invalid Time Zone value");

    await expect(
      profileResource.execute(profileCtx, "upsert", 0, {})
    ).rejects.toThrow("Invalid Time Zone value");
  });

  it("surfaces DomainSyncError commandName and reason instead of generic status fallback", () => {
    const parsed422 = parsePealError({
      response: {
        data: {
          commandName: "CreatePost",
          error: "DomainSyncError",
          reason: "Workspace quota reached",
        },
        status: 422,
      },
    });

    const parsed500 = parsePealError({
      response: {
        data: {
          commandName: "SchedulePost",
          error: "DomainSyncError",
          reason:
            "Your change was saved, but Peal could not finish applying it. Retry with the same commandId.",
        },
        status: 500,
      },
    });

    expect({ parsed422, parsed500 }).toStrictEqual({
      parsed422: {
        description: "Workspace quota reached",
        httpCode: "422",
        message: "Peal could not finish applying CreatePost",
      },
      parsed500: {
        description:
          "Your change was saved, but Peal could not finish applying it. Retry with the same commandId.",
        httpCode: "500",
        message: "Peal could not finish applying SchedulePost",
      },
    });
  });
});
