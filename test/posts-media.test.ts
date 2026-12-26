import { createHash } from "node:crypto";

import type { IDataObject, IHttpRequestOptions } from "n8n-workflow";
import { NodeApiError, NodeOperationError } from "n8n-workflow";
import { describe, expect, it, vi } from "vitest";

import { mediaResource } from "../nodes/Peal/actions/media/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import {
  asDataObject,
  asRecordArray,
  asText,
  isRecord,
} from "../nodes/Peal/transport/parse.js";
import { makeMockExecuteContext } from "./helpers.js";

const SAMPLE_CONNECTIONS = {
  connections: {
    soc_ig_1: {
      displayName: "Northstar IG",
      handle: "@northstar",
      platform: "instagram",
      profileId: "prof_brand_b",
      status: "active",
    },
    soc_li_1: {
      displayName: "Northstar LinkedIn",
      handle: "@northstar",
      platform: "linkedin",
      profileId: "prof_brand_a",
      status: "active",
    },
    soc_x_1: {
      displayName: "Northstar X",
      handle: "@northstar_x",
      platform: "x",
      profileId: "prof_brand_a",
      status: "active",
    },
  },
};

const SAMPLE_POSTS_VIEW = {
  posts: {
    post_1: {
      partCount: 1,
      previewText: "Launch announcement",
      publishedAt: null,
      revision: 2,
      scheduledAt: "2026-06-01T10:00:00.000Z",
      status: "scheduled",
      targetCount: 1,
      targets: [
        {
          platform: "linkedin",
          socialAccountId: "soc_li_1",
          targetId: "tgt_1",
        },
      ],
      timeZone: "America/New_York",
      title: "Q2 Launch",
    },
    post_2: {
      partCount: 2,
      previewText: "Behind the scenes reel",
      publishedAt: "2026-05-01T12:00:00.000Z",
      revision: 1,
      scheduledAt: "2026-05-01T12:00:00.000Z",
      status: "published",
      targetCount: 1,
      targets: [
        {
          platform: "instagram",
          socialAccountId: "soc_ig_1",
          targetId: "tgt_2",
        },
      ],
      timeZone: "UTC",
      title: "BTS Reel",
    },
    post_3: {
      partCount: 1,
      previewText: "Draft thread",
      publishedAt: null,
      revision: 1,
      scheduledAt: null,
      status: "draft",
      targetCount: 1,
      targets: [
        {
          platform: "x",
          socialAccountId: "soc_x_1",
          targetId: "tgt_3",
        },
      ],
      timeZone: null,
      title: "Draft Note",
    },
  },
};

const makeWorkspaceCache = () => ({ workspaceId: "ws_synthetic_1" });

describe("postResource metadata", () => {
  it("exposes 9 Post operations sorted alphabetically by name with required getMany copy", () => {
    const opProp = postResource.description.find(
      (prop) => prop.name === "operation"
    );

    const returnAllProp = postResource.description.find(
      (prop) => prop.name === "returnAll"
    );

    const limitProp = postResource.description.find(
      (prop) => prop.name === "limit"
    );

    const opOptions = asRecordArray(opProp?.options);
    const names = opOptions.map((opt) => asText(opt.name) ?? "");

    const sortedNames = names.toSorted((left, right) =>
      left.localeCompare(right)
    );

    expect({
      count: names.length,
      isSorted: names.join("|") === sortedNames.join("|"),
      limitDesc: limitProp?.description,
      returnAllDesc: returnAllProp?.description,
    }).toStrictEqual({
      count: 9,
      isSorted: true,
      limitDesc: "Max number of results to return",
      returnAllDesc:
        "Whether to return all results or only up to a given limit",
    });
  });
});

describe("postResource create, update, and lifecycle commands", () => {
  it("creates a draft post with media alt text, follow-ups, first comment, and platform options", async () => {
    const requests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        if (opts.url.includes("WorkspaceConnections")) {
          return SAMPLE_CONNECTIONS;
        }

        return {
          commits: [{ stream: "post:ws_synthetic_1:p", version: 1 }],
          reply: { postId: "post_created_1" },
          stream: "post:ws_synthetic_1:p",
          version: 1,
        };
      },
      parameters: {
        additionalFields: {
          commandId: "cmd_create_1",
          consistency: "strong",
          firstComment: "Read the full changelog in bio",
          followUps: {
            item: [
              { mediaIds: "med_2, med_3", text: "Second part of the thread" },
            ],
          },
          media: {
            item: [{ altText: "Product dashboard", mediaId: "med_1" }],
          },
          platformOptions: JSON.stringify({
            linkedin: { visibility: "public" },
            x: { replySettings: "following" },
          }),
          title: "Launch Post",
        },
        publishMode: "draft",
        socialAccountIds: ["soc_li_1", "soc_x_1"],
        text: "Introducing Peal v2",
      },
    });

    const result = await postResource.execute(
      ctx,
      "create",
      0,
      makeWorkspaceCache()
    );

    const createReq = requests.find((req) =>
      req.url.endsWith("/v1/CreatePost")
    );

    const body = asDataObject(createReq?.body);
    const input = asDataObject(body.input);
    const targets = asRecordArray(input.targets);

    expect({
      commandId: body.commandId,
      consistency: body.consistency,
      hasIdempotencyKey: (asText(input.idempotencyKey) ?? "").startsWith(
        "idem_"
      ),
      parts: input.parts,
      resultPostId: isRecord(result) ? result.postId : undefined,
    }).toStrictEqual({
      commandId: "cmd_create_1",
      consistency: "strong",
      hasIdempotencyKey: true,
      parts: [
        {
          altTextByMediaId: { med_1: "Product dashboard" },
          mediaIds: ["med_1"],
          text: "Introducing Peal v2",
        },
        {
          mediaIds: ["med_2", "med_3"],
          text: "Second part of the thread",
        },
      ],
      resultPostId: "post_created_1",
    });

    expect(
      targets.map((target) => ({
        firstComment: target.firstComment,
        options: target.options,
        platform: target.platform,
        socialAccountId: target.socialAccountId,
      }))
    ).toStrictEqual([
      {
        firstComment: "Read the full changelog in bio",
        options: { platform: "linkedin", visibility: "public" },
        platform: "linkedin",
        socialAccountId: "soc_li_1",
      },
      {
        firstComment: "Read the full changelog in bio",
        options: { platform: "x", replySettings: "following" },
        platform: "x",
        socialAccountId: "soc_x_1",
      },
    ]);
  });

  it("publishes immediately in publishMode now by chaining SchedulePost with workflow timezone", async () => {
    const paths: string[] = [];
    let scheduleBody: IDataObject = {};

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        paths.push(opts.url);

        if (opts.url.includes("WorkspaceConnections")) {
          return SAMPLE_CONNECTIONS;
        }

        if (opts.url.endsWith("/v1/CreatePost")) {
          return {
            commits: [],
            reply: { postId: "post_now_1" },
            stream: "post:ws_synthetic_1:post_now_1",
            version: 1,
          };
        }

        scheduleBody = asDataObject(opts.body);

        return {
          commits: [],
          reply: null,
          stream: "post:ws_synthetic_1:post_now_1",
          version: 2,
        };
      },
      parameters: {
        additionalFields: {},
        publishMode: "now",
        socialAccountIds: ["soc_li_1"],
        text: "Publishing right now",
        timeZone: "",
      },
      timezone: "Europe/Paris",
    });

    const result = await postResource.execute(
      ctx,
      "create",
      0,
      makeWorkspaceCache()
    );

    const scheduleInput = asDataObject(scheduleBody.input);

    expect({
      calledSchedule: paths.some((url) => url.endsWith("/v1/SchedulePost")),
      hasScheduleReceipt: isRecord(result) && isRecord(result.scheduleReceipt),
      postId: isRecord(result) ? result.postId : undefined,
      scheduledAtIso: !Number.isNaN(
        Date.parse(asText(scheduleInput.scheduledAt) ?? "")
      ),
      timeZone: scheduleInput.timeZone,
    }).toStrictEqual({
      calledSchedule: true,
      hasScheduleReceipt: true,
      postId: "post_now_1",
      scheduledAtIso: true,
      timeZone: "Europe/Paris",
    });
  });

  it("chains SchedulePost with converted ISO timestamp in publishMode schedule", async () => {
    let scheduleInput: IDataObject = {};

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        if (opts.url.includes("WorkspaceConnections")) {
          return SAMPLE_CONNECTIONS;
        }

        if (opts.url.endsWith("/v1/CreatePost")) {
          return {
            commits: [],
            reply: { postId: "post_sched_1" },
            stream: "post:ws_synthetic_1:post_sched_1",
            version: 1,
          };
        }

        scheduleInput = asDataObject(asDataObject(opts.body).input);

        return { commits: [], reply: null, stream: "post", version: 2 };
      },
      parameters: {
        additionalFields: {},
        publishMode: "schedule",
        scheduledAt: "2026-07-04T15:30:00Z",
        socialAccountIds: ["soc_x_1"],
        text: "Scheduled post",
        timeZone: "America/Chicago",
      },
    });

    const result = await postResource.execute(
      ctx,
      "create",
      0,
      makeWorkspaceCache()
    );

    expect({
      postId: isRecord(result) ? result.postId : undefined,
      scheduledAt: scheduleInput.scheduledAt,
      timeZone: scheduleInput.timeZone,
    }).toStrictEqual({
      postId: "post_sched_1",
      scheduledAt: "2026-07-04T15:30:00.000Z",
      timeZone: "America/Chicago",
    });
  });

  it("rejects create when a selected social account is missing from WorkspaceConnections", async () => {
    const ctx = makeMockExecuteContext({
      onAuthRequest: () => null,
      parameters: {
        additionalFields: {},
        publishMode: "draft",
        socialAccountIds: ["soc_missing_99"],
        text: "Hello",
      },
    });

    await expect(
      postResource.execute(ctx, "create", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);
  });

  it("updates a post and exposes top-level revision from the command reply", async () => {
    let updateBody: IDataObject = {};

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        if (opts.url.includes("WorkspaceConnections")) {
          return SAMPLE_CONNECTIONS;
        }

        updateBody = asDataObject(opts.body);

        return {
          commits: [],
          reply: { revision: 4 },
          stream: "post:ws_synthetic_1:post_1",
          version: 4,
        };
      },
      parameters: {
        additionalFields: { title: "Updated Title" },
        postId: { mode: "id", value: "post_1" },
        socialAccountIds: ["soc_li_1"],
        text: "Updated copy",
      },
    });

    const result = await postResource.execute(
      ctx,
      "update",
      0,
      makeWorkspaceCache()
    );

    const input = asDataObject(updateBody.input);

    expect({
      postId: input.postId,
      revision: isRecord(result) ? result.revision : undefined,
      title: input.title,
    }).toStrictEqual({
      postId: "post_1",
      revision: 4,
      title: "Updated Title",
    });
  });

  it("cancels, submits for review, and schedules existing posts", async () => {
    const seenPaths: string[] = [];
    const seenInputs: IDataObject[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        seenPaths.push(opts.url);
        seenInputs.push(asDataObject(asDataObject(opts.body).input));

        return { commits: [], reply: null, stream: "post", version: 2 };
      },
      parameters: {
        additionalFields: { revision: 3 },
        postId: { mode: "list", value: "post_1" },
        scheduledAt: "2026-08-10T09:00:00Z",
        timeZone: "UTC",
      },
    });

    await postResource.execute(ctx, "cancel", 0, makeWorkspaceCache());
    await postResource.execute(ctx, "submitForReview", 0, makeWorkspaceCache());
    await postResource.execute(ctx, "schedule", 0, makeWorkspaceCache());

    expect({
      paths: seenPaths.map((url) => new URL(url).pathname),
      scheduleRevision: seenInputs[2]?.revision,
    }).toStrictEqual({
      paths: ["/v1/CancelPost", "/v1/SubmitPostForReview", "/v1/SchedulePost"],
      scheduleRevision: 3,
    });
  });
});

describe("postResource get, getMany, retryTarget, and validate", () => {
  it("retrieves a single post by resourceLocator and throws cleanly on null view", async () => {
    const ctxFound = makeMockExecuteContext({
      onAuthRequest: () => SAMPLE_POSTS_VIEW,
      parameters: { postId: { mode: "list", value: "post_2" } },
    });

    const found = await postResource.execute(
      ctxFound,
      "get",
      0,
      makeWorkspaceCache()
    );

    const ctxNull = makeMockExecuteContext({
      onAuthRequest: () => null,
      parameters: { postId: { mode: "id", value: "post_missing" } },
    });

    expect(isRecord(found) ? found.title : undefined).toBe("BTS Reel");
    await expect(
      postResource.execute(ctxNull, "get", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);
  });

  it("filters getMany by profileId via WorkspaceConnections join and formats output modes", async () => {
    const ctxProfile = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        if (opts.url.includes("WorkspaceConnections")) {
          return SAMPLE_CONNECTIONS;
        }

        return SAMPLE_POSTS_VIEW;
      },
      parameters: {
        filters: { profileId: "prof_brand_a" },
        limit: 1,
        outputMode: "selectedFields",
        returnAll: false,
        selectedFields: ["title"],
      },
    });

    const profileResults = await postResource.execute(
      ctxProfile,
      "getMany",
      0,
      makeWorkspaceCache()
    );

    const ctxNull = makeMockExecuteContext({
      onAuthRequest: () => null,
      parameters: {
        filters: {},
        limit: 50,
        outputMode: "simplified",
        returnAll: true,
        selectedFields: [],
      },
    });

    const emptyResults = await postResource.execute(
      ctxNull,
      "getMany",
      0,
      makeWorkspaceCache()
    );

    expect({
      emptyCount: Array.isArray(emptyResults) ? emptyResults.length : -1,
      profileResults,
    }).toStrictEqual({
      emptyCount: 0,
      profileResults: [{ postId: "post_1", title: "Q2 Launch" }],
    });
  });

  it("retries a failed target and validates post payloads against platforms", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        if (opts.url.endsWith("/retry")) {
          return {
            data: { postId: "post_1", status: "queued", targetId: "tgt_1" },
          };
        }

        return {
          data: { issues: [], valid: true, warnings: [] },
        };
      },
      parameters: {
        additionalFields: {
          followUps: { item: [{ text: "Thread follow-up" }] },
          mediaMeta: JSON.stringify([
            { byteSize: 1024, contentType: "image/png" },
          ]),
          platformOptions: JSON.stringify({
            linkedin: { visibility: "public" },
          }),
        },
        platforms: ["linkedin", "x"],
        postId: { mode: "id", value: "post_1" },
        targetId: "tgt_1",
        text: "Preflight validation check",
      },
    });

    const retryResult = await postResource.execute(
      ctx,
      "retryTarget",
      0,
      makeWorkspaceCache()
    );

    const validateResult = await postResource.execute(
      ctx,
      "validate",
      0,
      makeWorkspaceCache()
    );

    const validateBody = asDataObject(seen[1]?.body);

    expect({
      partCount: asRecordArray(validateBody.parts).length,
      retryPath: seen[0] === undefined ? "" : new URL(seen[0].url).pathname,
      retryResult,
      targetPlatforms: asRecordArray(validateBody.targets).map(
        (target) => target.platform
      ),
      validateResult,
    }).toStrictEqual({
      partCount: 2,
      retryPath: "/v1/posts/post_1/targets/tgt_1/retry",
      retryResult: { postId: "post_1", status: "queued", targetId: "tgt_1" },
      targetPlatforms: ["linkedin", "x"],
      validateResult: { issues: [], valid: true, warnings: [] },
    });
  });
});

describe("mediaResource metadata and management operations", () => {
  it("exposes 5 sorted Media operations and Input Data Field Name without binary property copy", () => {
    const opProp = mediaResource.description.find(
      (prop) => prop.name === "operation"
    );

    const inputFieldProp = mediaResource.description.find(
      (prop) => prop.name === "inputDataFieldName"
    );

    const opNames = asRecordArray(opProp?.options).map(
      (opt) => asText(opt.name) ?? ""
    );

    const sortedNames = opNames.toSorted((left, right) =>
      left.localeCompare(right)
    );

    expect({
      count: opNames.length,
      hasBinaryPropertyText: /binary property/iu.test(
        `${inputFieldProp?.displayName ?? ""} ${inputFieldProp?.description ?? ""}`
      ),
      inputDisplayName: inputFieldProp?.displayName,
      isSorted: opNames.join("|") === sortedNames.join("|"),
    }).toStrictEqual({
      count: 5,
      hasBinaryPropertyText: false,
      inputDisplayName: "Input Data Field Name",
      isSorted: true,
    });
  });

  it("handles abortUpload, delete, importFromUrl, and resignParts", async () => {
    const seen: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        seen.push(opts);

        if (opts.method === "DELETE") {
          return { data: { mediaId: "med_1", status: "aborted" } };
        }

        if (opts.url.endsWith("/v1/DeleteMediaAsset")) {
          return { commits: [], reply: null, stream: "media", version: 2 };
        }

        if (opts.url.endsWith("/v1/media/from-url")) {
          return { data: { mediaId: "med_url_1", status: "ready" } };
        }

        return {
          data: {
            parts: [
              { partNumber: 1, uploadUrl: "https://s3.example.test/p1" },
              { partNumber: 3, uploadUrl: "https://s3.example.test/p3" },
            ],
          },
        };
      },
      parameters: {
        additionalFields: {
          idempotencyKey: "idem_url_1",
          mimeType: "image/jpeg",
          profileId: "prof_1",
        },
        fileName: "hero.jpg",
        mediaId: "med_1",
        partNumbers: "1, 3",
        sourceUrl: "https://cdn.example.com/hero.jpg",
      },
    });

    const aborted = await mediaResource.execute(
      ctx,
      "abortUpload",
      0,
      makeWorkspaceCache()
    );

    const deleted = await mediaResource.execute(
      ctx,
      "delete",
      0,
      makeWorkspaceCache()
    );

    const imported = await mediaResource.execute(
      ctx,
      "importFromUrl",
      0,
      makeWorkspaceCache()
    );

    const resigned = await mediaResource.execute(
      ctx,
      "resignParts",
      0,
      makeWorkspaceCache()
    );

    expect({
      abortedStatus: isRecord(aborted) ? aborted.status : undefined,
      deletedFlag: isRecord(deleted) ? deleted.deleted : undefined,
      importHeader: seen[2]?.headers?.["Idempotency-Key"],
      importedId: isRecord(imported) ? imported.mediaId : undefined,
      resignBody: seen[3]?.body,
    }).toStrictEqual({
      abortedStatus: "aborted",
      deletedFlag: true,
      importHeader: "idem_url_1",
      importedId: "med_url_1",
      resignBody: { partNumbers: [1, 3] },
    });

    expect(isRecord(resigned) ? asRecordArray(resigned.parts).length : 0).toBe(
      2
    );
  });
});

describe("mediaResource upload single_put, s3_multipart, abort, and pre-flight validation", () => {
  it("uploads via single_put sending verbatim headers with no Peal auth and completes with sha256", async () => {
    const payload = Buffer.from("synthetic-jpeg-bytes");
    const expectedSha256 = createHash("sha256").update(payload).digest("hex");
    const authRequests: IHttpRequestOptions[] = [];
    const rawRequests: IHttpRequestOptions[] = [];

    const ctx = makeMockExecuteContext({
      binary: {
        data: {
          buffer: payload,
          meta: {
            data: payload.toString("base64"),
            fileName: "photo.jpg",
            mimeType: "application/octet-stream",
          },
        },
      },
      onAuthRequest: (_cred, opts) => {
        authRequests.push(opts);

        if (opts.url.endsWith("/v1/media/uploads")) {
          return {
            data: {
              bucket: "peal-media",
              expiresInSeconds: 900,
              headers: {
                "content-type": "image/jpeg",
                "x-amz-checksum-sha256": "abc123",
              },
              mediaId: "med_single_1",
              objectKey: "test/photo.jpg",
              publicUrl: "https://cdn.peal.social/med_single_1",
              uploadMode: "single_put",
              uploadUrl: "https://s3.example.test/single-put",
              zeroRecompression: true,
            },
          };
        }

        return {
          data: {
            mediaId: "med_single_1",
            objectKey: "test/photo.jpg",
            publicUrl: "https://cdn.peal.social/med_single_1",
            status: "ready",
          },
        };
      },
      onRawRequest: (opts) => {
        rawRequests.push(opts);

        return { headers: { etag: '"single-etag"' }, statusCode: 200 };
      },
      parameters: {
        additionalFields: {},
        inputDataFieldName: "data",
      },
    });

    const result = await mediaResource.execute(
      ctx,
      "upload",
      0,
      makeWorkspaceCache()
    );

    expect({
      completeBody: authRequests[1]?.body,
      initBody: authRequests[0]?.body,
      putHasAuthHeader:
        rawRequests[0]?.headers !== undefined &&
        "Authorization" in rawRequests[0].headers,
      putHeaders: rawRequests[0]?.headers,
      resultStatus: isRecord(result) ? result.status : undefined,
    }).toStrictEqual({
      completeBody: { sha256: expectedSha256 },
      initBody: {
        byteSize: payload.byteLength,
        fileName: "photo.jpg",
        mimeType: "image/jpeg",
      },
      putHasAuthHeader: false,
      putHeaders: {
        "content-type": "image/jpeg",
        "x-amz-checksum-sha256": "abc123",
      },
      resultStatus: "ready",
    });
  });

  it("uploads via s3_multipart slicing sequentially with content-length and completing with ETags", async () => {
    const payload = Buffer.from("0123456789");
    const expectedSha256 = createHash("sha256").update(payload).digest("hex");

    const rawParts: {
      byteLength: number;
      contentLength: unknown;
      url: string;
    }[] = [];

    let completeBody: IDataObject = {};

    const ctx = makeMockExecuteContext({
      binary: {
        video: {
          buffer: payload,
          meta: {
            data: payload.toString("base64"),
            fileName: "clip.mp4",
            mimeType: "video/mp4",
          },
        },
      },
      onAuthRequest: (_cred, opts) => {
        if (opts.url.endsWith("/v1/media/uploads")) {
          return {
            data: {
              bucket: "peal-media",
              expiresInSeconds: 900,
              mediaId: "med_mp_1",
              objectKey: "test/clip.mp4",
              partSizeBytes: 4,
              parts: [
                { partNumber: 2, uploadUrl: "https://s3.example.test/part-2" },
                { partNumber: 1, uploadUrl: "https://s3.example.test/part-1" },
                { partNumber: 3, uploadUrl: "https://s3.example.test/part-3" },
              ],
              publicUrl: "https://cdn.peal.social/med_mp_1",
              uploadId: "up_1",
              uploadMode: "s3_multipart",
              zeroRecompression: true,
            },
          };
        }

        completeBody = asDataObject(opts.body);

        return {
          data: {
            mediaId: "med_mp_1",
            objectKey: "test/clip.mp4",
            publicUrl: "https://cdn.peal.social/med_mp_1",
            status: "ready",
          },
        };
      },
      onRawRequest: (opts) => {
        const chunk = Buffer.isBuffer(opts.body) ? opts.body : Buffer.alloc(0);

        rawParts.push({
          byteLength: chunk.byteLength,
          contentLength: opts.headers?.["content-length"],
          url: opts.url,
        });

        const partSuffix = opts.url.slice(-1);

        return { headers: { ETag: `"etag-${partSuffix}"` }, statusCode: 200 };
      },
      parameters: {
        additionalFields: { multipart: true },
        inputDataFieldName: "video",
      },
    });

    const result = await mediaResource.execute(
      ctx,
      "upload",
      0,
      makeWorkspaceCache()
    );

    expect({
      completeBody,
      rawParts,
      resultStatus: isRecord(result) ? result.status : undefined,
    }).toStrictEqual({
      completeBody: {
        parts: [
          { etag: '"etag-1"', partNumber: 1 },
          { etag: '"etag-2"', partNumber: 2 },
          { etag: '"etag-3"', partNumber: 3 },
        ],
        sha256: expectedSha256,
      },
      rawParts: [
        {
          byteLength: 4,
          contentLength: "4",
          url: "https://s3.example.test/part-1",
        },
        {
          byteLength: 4,
          contentLength: "4",
          url: "https://s3.example.test/part-2",
        },
        {
          byteLength: 2,
          contentLength: "2",
          url: "https://s3.example.test/part-3",
        },
      ],
      resultStatus: "ready",
    });
  });

  it("aborts multipart upload via DELETE when an S3 part PUT fails", async () => {
    const authCalls: { method: string; path: string }[] = [];
    let partAttempt = 0;

    const ctx = makeMockExecuteContext({
      binary: {
        data: {
          buffer: Buffer.from("abcdefgh"),
          meta: {
            data: "YWJjZGVmZ2g=",
            fileName: "clip.mp4",
            mimeType: "video/mp4",
          },
        },
      },
      onAuthRequest: (_cred, opts) => {
        authCalls.push({
          method: opts.method ?? "GET",
          path: new URL(opts.url).pathname,
        });

        if (opts.method === "DELETE") {
          return { data: { mediaId: "med_fail_1", status: "aborted" } };
        }

        return {
          data: {
            bucket: "peal-media",
            expiresInSeconds: 900,
            mediaId: "med_fail_1",
            objectKey: "test/clip.mp4",
            partSizeBytes: 4,
            parts: [
              { partNumber: 1, uploadUrl: "https://s3.example.test/p1" },
              { partNumber: 2, uploadUrl: "https://s3.example.test/p2" },
            ],
            publicUrl: "https://cdn.peal.social/med_fail_1",
            uploadMode: "s3_multipart",
            zeroRecompression: true,
          },
        };
      },
      onRawRequest: () => {
        partAttempt += 1;

        if (partAttempt === 2) {
          throw new Error("S3 part upload interrupted");
        }

        return { headers: { etag: '"etag-1"' }, statusCode: 200 };
      },
      parameters: {
        additionalFields: {},
        inputDataFieldName: "data",
      },
    });

    await expect(
      mediaResource.execute(ctx, "upload", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeApiError);

    expect(authCalls).toStrictEqual([
      { method: "POST", path: "/v1/media/uploads" },
      { method: "DELETE", path: "/v1/media/uploads/med_fail_1" },
    ]);
  });

  it("rejects empty, unsupported MIME, and oversized files before calling Peal", async () => {
    const onAuthRequest = vi.fn<() => Record<string, never>>(() => ({}));

    const ctxEmpty = makeMockExecuteContext({
      binary: {
        data: {
          buffer: Buffer.alloc(0),
          meta: { data: "", fileName: "empty.png", mimeType: "image/png" },
        },
      },
      onAuthRequest,
      parameters: { additionalFields: {}, inputDataFieldName: "data" },
    });

    const ctxUnsupported = makeMockExecuteContext({
      binary: {
        data: {
          buffer: Buffer.from("plain text"),
          meta: {
            data: "cGxhaW4=",
            fileName: "note.txt",
            mimeType: "text/plain",
          },
        },
      },
      onAuthRequest,
      parameters: { additionalFields: {}, inputDataFieldName: "data" },
    });

    const oversizedBuffer = Buffer.alloc(50 * 1024 * 1024 + 1);

    const ctxOversized = makeMockExecuteContext({
      binary: {
        data: {
          buffer: oversizedBuffer,
          meta: { data: "", fileName: "huge.png", mimeType: "image/png" },
        },
      },
      onAuthRequest,
      parameters: { additionalFields: {}, inputDataFieldName: "data" },
    });

    await expect(
      mediaResource.execute(ctxEmpty, "upload", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);

    await expect(
      mediaResource.execute(ctxUnsupported, "upload", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);

    await expect(
      mediaResource.execute(ctxOversized, "upload", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);

    expect(onAuthRequest).not.toHaveBeenCalled();
  });
});

describe("additional edge cases for posts and media", () => {
  it("filters getMany by status and socialAccountId across raw and simplified modes", async () => {
    const ctxStatus = makeMockExecuteContext({
      onAuthRequest: () => SAMPLE_POSTS_VIEW,
      parameters: {
        filters: { socialAccountId: "soc_ig_1", status: "published" },
        limit: 50,
        outputMode: "simplified",
        returnAll: false,
        selectedFields: [],
      },
    });

    const simplified = await postResource.execute(
      ctxStatus,
      "getMany",
      0,
      makeWorkspaceCache()
    );

    const ctxRaw = makeMockExecuteContext({
      onAuthRequest: () => SAMPLE_POSTS_VIEW,
      parameters: {
        filters: { status: "draft" },
        limit: 50,
        outputMode: "raw",
        returnAll: true,
        selectedFields: [],
      },
    });

    const raw = await postResource.execute(
      ctxRaw,
      "getMany",
      0,
      makeWorkspaceCache()
    );

    expect({
      rawRevision:
        Array.isArray(raw) && isRecord(raw[0]) ? raw[0].revision : undefined,
      simplifiedHasTargets:
        Array.isArray(simplified) && isRecord(simplified[0])
          ? "targets" in simplified[0]
          : true,
      simplifiedId:
        Array.isArray(simplified) && isRecord(simplified[0])
          ? simplified[0].postId
          : undefined,
    }).toStrictEqual({
      rawRevision: 1,
      simplifiedHasTargets: false,
      simplifiedId: "post_2",
    });
  });

  it("aborts multipart upload when storage omits ETag and rejects invalid scheduledAt before CreatePost", async () => {
    const mediaAuthMethods: string[] = [];

    const ctxMissingEtag = makeMockExecuteContext({
      binary: {
        data: {
          buffer: Buffer.from("abcd"),
          meta: { data: "YWJjZA==", fileName: "a.mp4", mimeType: "video/mp4" },
        },
      },
      onAuthRequest: (_cred, opts) => {
        mediaAuthMethods.push(opts.method ?? "GET");

        if (opts.method === "DELETE") {
          return { data: { mediaId: "med_noetag", status: "aborted" } };
        }

        return {
          data: {
            bucket: "peal-media",
            expiresInSeconds: 900,
            mediaId: "med_noetag",
            objectKey: "test/a.mp4",
            partSizeBytes: 4,
            parts: [{ partNumber: 1, uploadUrl: "https://s3.example.test/p1" }],
            publicUrl: "https://cdn.peal.social/med_noetag",
            uploadMode: "s3_multipart",
            zeroRecompression: true,
          },
        };
      },
      onRawRequest: () => ({ headers: {}, statusCode: 200 }),
      parameters: { additionalFields: {}, inputDataFieldName: "data" },
    });

    const postAuthPaths: string[] = [];

    const ctxBadDate = makeMockExecuteContext({
      onAuthRequest: (_cred, opts) => {
        postAuthPaths.push(new URL(opts.url).pathname);

        return SAMPLE_CONNECTIONS;
      },
      parameters: {
        additionalFields: {},
        publishMode: "schedule",
        scheduledAt: "not-a-date",
        socialAccountIds: ["soc_li_1"],
        text: "Bad date test",
      },
    });

    await expect(
      mediaResource.execute(ctxMissingEtag, "upload", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);

    await expect(
      postResource.execute(ctxBadDate, "create", 0, makeWorkspaceCache())
    ).rejects.toThrow(NodeOperationError);

    expect({
      createCalled: postAuthPaths.includes("/v1/CreatePost"),
      mediaAuthMethods,
    }).toStrictEqual({
      createCalled: false,
      mediaAuthMethods: ["POST", "DELETE"],
    });
  });
});
