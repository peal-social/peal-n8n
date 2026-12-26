import { describe, expect, it } from "vitest";

import { PealApi } from "../credentials/PealApi.credentials.js";
import { PealOAuth2Api } from "../credentials/PealOAuth2Api.credentials.js";
import { PealWebhookApi } from "../credentials/PealWebhookApi.credentials.js";
import {
  decodeWebhookSecret,
  pealWebhookCredentialTest,
} from "../nodes/PealTrigger/credential-test.js";
import { makeFakeCredentialTestContext } from "./helpers.js";

describe("PealApi credential", () => {
  it("targets api.peal.social and tests with GET /v1/usage", () => {
    const cred = new PealApi();
    const serverProp = cred.properties.find((prop) => prop.name === "server");

    const workspaceProp = cred.properties.find(
      (prop) => prop.name === "workspaceId"
    );

    expect({
      authHeader: cred.authenticate.properties.headers?.Authorization,
      displayName: cred.displayName,
      hasWorkspaceOverride: workspaceProp !== undefined,
      name: cred.name,
      serverDefault: serverProp?.default,
      testUrl: cred.test.request.url,
    }).toStrictEqual({
      authHeader: "=Bearer {{$credentials.apiKey}}",
      displayName: "Peal API",
      hasWorkspaceOverride: true,
      name: "pealApi",
      serverDefault: "https://api.peal.social",
      testUrl: "/v1/usage",
    });
  });
});

describe("PealOAuth2Api credential", () => {
  it("extends oAuth2Api with PKCE, custom scopes, clientType, and /v1/usage test", () => {
    const cred = new PealOAuth2Api();
    const byName = new Map(cred.properties.map((prop) => [prop.name, prop]));

    expect({
      authUrl: byName.get("authUrl")?.default,
      clientSecretRequired: byName.get("clientSecret")?.required,
      extends: cred.extends,
      grantType: byName.get("grantType")?.default,
      hasClientType: byName.has("clientType"),
      hasCustomScopes: byName.has("customScopes"),
      testUrl: cred.test.request.url,
      tokenUrl: byName.get("accessTokenUrl")?.default,
    }).toStrictEqual({
      authUrl:
        '={{ ($self["server"] || "https://api.peal.social").replace(/\\/+$/, "") + "/api/auth/oauth2/authorize" }}',
      clientSecretRequired: false,
      extends: ["oAuth2Api"],
      grantType: "pkce",
      hasClientType: true,
      hasCustomScopes: true,
      testUrl: "/v1/usage",
      tokenUrl:
        '={{ ($self["server"] || "https://api.peal.social").replace(/\\/+$/, "") + "/api/auth/oauth2/token" }}',
    });
  });
});

describe("PealWebhookApi credential and local test", () => {
  it("uses Peal Webhook API displayName and validates whsec_ secrets", async () => {
    const cred = new PealWebhookApi();
    const validKey = `whsec_${Buffer.from("synthetic-secret-key").toString("base64")}`;
    const testContext = makeFakeCredentialTestContext();

    const validRes = await pealWebhookCredentialTest.call(testContext, {
      data: { signingSecret: validKey },
      id: "cred_1",
      name: "Peal Webhook",
      type: "pealWebhookApi",
    });

    const emptyRes = await pealWebhookCredentialTest.call(testContext, {
      data: { signingSecret: "   " },
      id: "cred_2",
      name: "Peal Webhook",
      type: "pealWebhookApi",
    });

    expect({
      decodedLen: decodeWebhookSecret(validKey).length,
      displayName: cred.displayName,
      emptyStatus: emptyRes.status,
      validStatus: validRes.status,
    }).toStrictEqual({
      decodedLen: 20,
      displayName: "Peal Webhook API",
      emptyStatus: "Error",
      validStatus: "OK",
    });
  });
});
