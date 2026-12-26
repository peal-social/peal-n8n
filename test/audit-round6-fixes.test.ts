import type { IHttpRequestOptions } from "n8n-workflow";
import { NodeApiError } from "n8n-workflow";
import { describe, expect, it } from "vitest";

import { connectionResource } from "../nodes/Peal/actions/connection/index.js";
import { postResource } from "../nodes/Peal/actions/post/index.js";
import { toPealApiError } from "../nodes/Peal/transport/errors.js";
import { asBoolean, asJsonObject } from "../nodes/Peal/transport/parse.js";
import { FAKE_PEAL_NODE, makeMockExecuteContext } from "./helpers.js";

const WS_CREDS = {
  apiKey: "peal_sk_synthetic_test",
  server: "https://api.peal.social",
  workspaceId: "ws_synthetic_1",
};

interface FakeSocket {
  _httpMessage?: FakeRequest;
}

interface FakeRequest {
  socket: FakeSocket;
}

interface CyclicNode {
  ok: boolean;
  self?: CyclicNode;
}

describe("Audit Round 6 fixes", () => {
  it("handles circular AxiosError graphs without stack overflow and strips Authorization tokens", () => {
    const fakeSocket: FakeSocket = {};
    const fakeRequest: FakeRequest = { socket: fakeSocket };

    fakeSocket._httpMessage = fakeRequest;

    const axiosLike = Object.assign(
      new Error("Request failed with status code 403"),
      {
        config: {
          headers: {
            Authorization: "Bearer peal_sk_synthetic_secret_never_leak",
          },
        },
        request: fakeRequest,
        response: {
          data: {
            error: {
              code: "FORBIDDEN_SCOPE",
              hint: "Grant ads:propose on the API key",
              message: "Missing scope ads:propose",
            },
          },
          request: fakeRequest,
          status: 403,
        },
      }
    );

    const n8nWrapped = new NodeApiError(FAKE_PEAL_NODE, {
      message: axiosLike.message,
      statusCode: 403,
    });

    n8nWrapped.cause = axiosLike;

    const first = toPealApiError(FAKE_PEAL_NODE, n8nWrapped, 0);
    const second = toPealApiError(FAKE_PEAL_NODE, first, 0);
    const serialized = JSON.stringify({ first, second });

    expect({
      description: first.description,
      httpCode: first.httpCode,
      leakedToken: serialized.includes("peal_sk_synthetic_secret_never_leak"),
      message: first.message,
      secondMessage: second.message,
    }).toStrictEqual({
      description: "Grant ads:propose on the API key",
      httpCode: "403",
      leakedToken: false,
      message: "Missing scope ads:propose [item 0]",
      secondMessage: "Missing scope ads:propose [item 0]",
    });
  });

  it("guards asJsonObject against circular graphs", () => {
    const cyclic: CyclicNode = { ok: true };

    cyclic.self = cyclic;

    expect(asJsonObject(cyclic)).toStrictEqual({
      ok: true,
      self: "[Circular]",
    });
  });

  it("coerces stringified booleans in asBoolean and honors expression booleans in actions", async () => {
    const requests: IHttpRequestOptions[] = [];

    const postCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: () => ({
        posts: {
          post_1: { postId: "post_1", status: "draft" },
          post_2: { postId: "post_2", status: "draft" },
        },
      }),
      parameters: {
        filters: {},
        limit: 1,
        outputMode: "simplified",
        returnAll: "true",
      },
    });

    const connCtx = makeMockExecuteContext({
      credentials: WS_CREDS,
      onAuthRequest: (_cred, opts) => {
        requests.push(opts);

        return { data: { sessionId: "cs_1" } };
      },
      parameters: {
        additionalFields: { headless: "true" },
        platform: "linkedin",
        profileId: { mode: "id", value: "prof_1" },
        redirectUrl: "https://example.com/cb",
      },
    });

    const allPosts = await postResource.execute(postCtx, "getMany", 0, {});

    await connectionResource.execute(connCtx, "createConnectSession", 0, {});

    expect({
      allPostsCount: allPosts.length,
      headlessSent: requests[0]?.body,
      parsedFalse: asBoolean(" FALSE "),
      parsedInvalid: asBoolean("yes"),
      parsedTrue: asBoolean("True"),
    }).toStrictEqual({
      allPostsCount: 2,
      headlessSent: {
        headless: true,
        platform: "linkedin",
        profileId: "prof_1",
        redirectUrl: "https://example.com/cb",
      },
      parsedFalse: false,
      parsedInvalid: undefined,
      parsedTrue: true,
    });
  });
});
