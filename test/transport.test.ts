import type { IHttpRequestOptions } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import {
  searchConnections,
  searchPosts,
} from "../nodes/Peal/methods/list-search.js";
import { getSocialAccounts } from "../nodes/Peal/methods/load-options.js";
import {
  parsePealError,
  toPealApiError,
} from "../nodes/Peal/transport/errors.js";
import {
  applyClientLimit,
  formatOutputRecord,
} from "../nodes/Peal/transport/output.js";
import {
  discoverWorkspaceId,
  pealCommand,
  pealPaginateRest,
  pealView,
} from "../nodes/Peal/transport/peal-api.js";
import {
  inferSupportedMimeType,
  maxBytesForMimeType,
  putPresignedBytes,
} from "../nodes/Peal/transport/presigned-upload.js";
import {
  asLoadOptionsContext,
  FAKE_PEAL_NODE,
  makeMockExecuteContext,
} from "./helpers.js";

describe("workspaceId discovery and caching", () => {
  it("uses credential workspaceId override without calling /v1/usage", async () => {
    const onAuthRequest = vi.fn<() => Record<string, never>>(() => ({}));

    const ctx = makeMockExecuteContext({
      credentials: {
        apiKey: "peal_sk_synthetic_ads_only",
        server: "https://api.peal.social",
        workspaceId: "ws_override_123",
      },
      onAuthRequest,
    });

    const discovered = await discoverWorkspaceId(ctx, {});

    expect(discovered).toBe("ws_override_123");
    expect(onAuthRequest).not.toHaveBeenCalled();
  });

  it("discovers workspaceId via GET /v1/usage and caches per execution", async () => {
    const onAuthRequest = vi.fn<() => { data: { workspaceId: string } }>(
      () => ({ data: { workspaceId: "ws_discovered_1" } })
    );

    const ctx = makeMockExecuteContext({ onAuthRequest });
    const cache = {};

    const first = await discoverWorkspaceId(ctx, cache);
    const second = await discoverWorkspaceId(ctx, cache);

    expect([first, second, onAuthRequest.mock.calls.length]).toStrictEqual([
      "ws_discovered_1",
      "ws_discovered_1",
      1,
    ]);
  });

  it("explains workspace:read requirement when /v1/usage returns 403", async () => {
    const forbidden = Object.assign(new Error("Forbidden"), {
      response: {
        body: {
          _tag: "ApiForbiddenError",
          error: { code: "FORBIDDEN_SCOPE", message: "Missing scope" },
        },
        status: 403,
      },
    });

    const ctx = makeMockExecuteContext({
      onAuthRequest: () => {
        throw forbidden;
      },
    });

    await expect(discoverWorkspaceId(ctx)).rejects.toThrow(/workspace:read/u);
  });
});

describe("command envelopes, views, and pagination", () => {
  it("wraps domain commands with auto-generated commandId and input", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        return { reply: { postId: "post_1" }, version: 1 };
      },
    });

    await pealCommand(
      ctx,
      "CancelPost",
      { postId: "post_1", workspaceId: "ws_1" },
      { consistency: "strong" }
    );

    const [req] = seen;

    expect(req?.url).toBe("https://api.peal.social/v1/CancelPost");
    expect(req?.method).toBe("POST");
    expect(req?.body).toMatchObject({
      consistency: "strong",
      input: { postId: "post_1", workspaceId: "ws_1" },
    });
  });

  it("coalesces null Workspace views cleanly", async () => {
    const ctx = makeMockExecuteContext({
      onAuthRequest: () => null,
    });

    const view = await pealView(ctx, "WorkspacePosts", "ws_empty");

    expect(view).toBeNull();
  });

  it("paginates REST endpoints by cursor and respects limit", async () => {
    let call = 0;

    const ctx = makeMockExecuteContext({
      onAuthRequest: () => {
        call += 1;

        if (call === 1) {
          return {
            body: {
              data: [{ profileId: "p1" }, { profileId: "p2" }],
              pagination: { nextCursor: "cur_2" },
            },
            statusCode: 200,
          };
        }

        return {
          body: {
            data: [{ profileId: "p3" }],
            pagination: { nextCursor: null },
          },
          statusCode: 200,
        };
      },
    });

    const res = await pealPaginateRest(ctx, {
      limit: 50,
      path: "/v1/profiles",
      returnAll: true,
    });

    expect(res.items).toStrictEqual([
      { profileId: "p1" },
      { profileId: "p2" },
      { profileId: "p3" },
    ]);
  });

  it("handles 202 analytics backfill pending responses cleanly", async () => {
    const ctx = makeMockExecuteContext({
      onAuthRequest: () => ({
        body: { backfillJobId: "job_1", backfillPending: true },
        statusCode: 202,
      }),
    });

    const res = await pealPaginateRest(ctx, {
      limit: 50,
      path: "/v1/analytics/posts",
      returnAll: false,
    });

    expect(res.backfillPending).toStrictEqual({
      backfillJobId: "job_1",
      backfillPending: true,
      statusCode: 202,
    });
  });
});

describe("Peal dual error parsing and UX copy rules", () => {
  it("parses HumanSessionRequired and avoids forbidden UX words", () => {
    const parsed = parsePealError({
      response: {
        body: {
          _tag: "HumanSessionRequired",
          action: "register a webhook endpoint",
        },
        status: 403,
      },
    });

    const apiErr = toPealApiError(
      FAKE_PEAL_NODE,
      {
        response: {
          body: {
            _tag: "ApiBadRequestError",
            error: {
              code: "INVALID_INPUT",
              hint: "Provide a valid timezone",
              message: "Invalid request error with failure",
            },
          },
          status: 400,
        },
      },
      2
    );

    expect(parsed.httpCode).toBe("403");
    expect(parsed.message).toContain("register a webhook endpoint");
    expect(parsed.message).not.toMatch(
      /\b(?:error|problem|failure|mistake)\b/iu
    );
    expect(apiErr.message).toBe("Invalid request error with failure [item 2]");
  });
});

describe("presigned upload helpers and output formatting", () => {
  it("infers supported MIME types from filename and enforces size caps", () => {
    expect({
      inferredJpg: inferSupportedMimeType("application/octet-stream", "a.JPG"),
      inferredPdf: inferSupportedMimeType(undefined, "deck.pdf"),
      pdfMax: maxBytesForMimeType("application/pdf"),
      unsupported: inferSupportedMimeType("text/plain", "notes.txt"),
    }).toStrictEqual({
      inferredJpg: "image/jpeg",
      inferredPdf: "application/pdf",
      pdfMax: 100 * 1024 * 1024,
      unsupported: undefined,
    });
  });

  it("extracts case-insensitive ETag from presigned PUT responses", async () => {
    const ctx = makeMockExecuteContext({
      onRawRequest: () => ({
        headers: { ETag: '"abc123"' },
        statusCode: 200,
      }),
    });

    const result = await putPresignedBytes(
      ctx,
      "https://s3.example.test/upload",
      Buffer.from("hello"),
      { "content-length": "5" }
    );

    expect(result).toStrictEqual({ etag: '"abc123"', statusCode: 200 });
  });

  it("formats Simplified, Raw, and Selected Fields while preserving entity ID", () => {
    const record = {
      extra: 1,
      postId: "post_9",
      status: "scheduled",
      title: "Launch",
    };

    expect({
      limited: applyClientLimit([record, record], false, 1).length,
      selected: formatOutputRecord(
        record,
        "selectedFields",
        ["postId", "status"],
        ["title"],
        "postId"
      ),
      simplified: formatOutputRecord(
        record,
        "simplified",
        ["postId", "status"],
        [],
        "postId"
      ),
    }).toStrictEqual({
      limited: 1,
      selected: { postId: "post_9", title: "Launch" },
      simplified: { postId: "post_9", status: "scheduled" },
    });
  });
});

describe("listSearch and loadOptions methods", () => {
  it("handles null views and filters search results", async () => {
    const ctx = asLoadOptionsContext(
      makeMockExecuteContext({
        onAuthRequest: (_cred, opts) => {
          if (opts.url.endsWith("/v1/usage")) {
            return { data: { workspaceId: "ws_1" } };
          }

          if (opts.url.includes("WorkspacePosts")) {
            return null;
          }

          return {
            connections: {
              soc_1: {
                displayName: "Northstar LinkedIn",
                handle: "@northstar",
                platform: "linkedin",
                status: "active",
              },
            },
          };
        },
      })
    );

    const emptyPosts = await searchPosts.call(ctx);
    const matchedConn = await searchConnections.call(ctx, "northstar");
    const socialOpts = await getSocialAccounts.call(ctx);

    expect({
      emptyCount: emptyPosts.results.length,
      matchedId: matchedConn.results[0]?.value,
      optionName: socialOpts[0]?.name,
    }).toStrictEqual({
      emptyCount: 0,
      matchedId: "soc_1",
      optionName: "Northstar LinkedIn (LinkedIn)",
    });
  });
});
