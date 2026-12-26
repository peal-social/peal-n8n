import { describe, expect, it } from "vitest";

import openapi from "../contract/openapi.json";
import { Peal } from "../nodes/Peal/Peal.node.js";
import pealCodex from "../nodes/Peal/Peal.node.json";
import { SUBSCRIBABLE_EVENT_TYPES } from "../nodes/PealTrigger/events.js";
import { PealTrigger } from "../nodes/PealTrigger/PealTrigger.node.js";
import triggerCodex from "../nodes/PealTrigger/PealTrigger.node.json";
import pkg from "../package.json";

const HTTP_METHODS = new Set([
  "delete",
  "get",
  "head",
  "options",
  "patch",
  "post",
  "put",
]);

const IMPLEMENTED_OPERATIONS = [
  "DELETE /v1/media/uploads/{mediaId}",
  "GET /v1/WorkspaceAds/{key}",
  "GET /v1/WorkspaceAnalytics/{key}",
  "GET /v1/WorkspaceConnections/{key}",
  "GET /v1/WorkspaceEntitlements/{key}",
  "GET /v1/WorkspaceKeys/{key}",
  "GET /v1/WorkspaceMembers/{key}",
  "GET /v1/WorkspaceOrganicAnalytics/{key}",
  "GET /v1/WorkspacePosts/{key}",
  "GET /v1/WorkspaceQueueSlots/{key}",
  "GET /v1/WorkspaceReviews/{key}",
  "GET /v1/WorkspaceWebhooks/{key}",
  "GET /v1/analytics/accounts",
  "GET /v1/analytics/ads",
  "GET /v1/analytics/delta",
  "GET /v1/analytics/posts",
  "GET /v1/capabilities",
  "GET /v1/connect-sessions/{sessionId}",
  "GET /v1/profiles",
  "GET /v1/profiles/{profileId}",
  "GET /v1/usage",
  "GET /v1/ads/change-sheets/{changeSheetId}",
  "POST /v1/CancelPost",
  "POST /v1/ConfigureQueueSlots",
  "POST /v1/CreatePost",
  "POST /v1/CreateReviewBatch",
  "POST /v1/DeleteMediaAsset",
  "POST /v1/ProposeAdChange",
  "POST /v1/RevokeReviewBatch",
  "POST /v1/SchedulePost",
  "POST /v1/SubmitPostForReview",
  "POST /v1/UpdatePost",
  "POST /v1/ads/change-sheets",
  "POST /v1/connect-sessions",
  "POST /v1/connect-sessions/{sessionId}/finalize",
  "POST /v1/connections/bluesky/app-password",
  "POST /v1/media/from-url",
  "POST /v1/media/uploads",
  "POST /v1/media/uploads/{mediaId}/complete",
  "POST /v1/media/uploads/{mediaId}/parts/resign",
  "POST /v1/posts/validate",
  "POST /v1/posts/{postId}/targets/{targetId}/retry",
  "POST /v1/profiles",
  "POST /v1/webhooks/endpoints/{endpointId}/deliveries/{deliveryId}/replay",
  "POST /v1/webhooks/endpoints/{endpointId}/test",
  "PUT /v1/profiles/by-external/{externalId}",
];

const EXCLUDED_HUMAN_ONLY_OPERATIONS = [
  "DELETE /v1/ads/connections/{connectionId}",
  "PATCH /v1/ads/accounts/{adAccountId}",
  "POST /v1/AcceptInvitation",
  "POST /v1/ApproveAdChange",
  "POST /v1/CancelSubscription",
  "POST /v1/ChangeMemberRole",
  "POST /v1/ConfigureAdAccountWrites",
  "POST /v1/ConfigureXGuardrail",
  "POST /v1/ConnectAdAccount",
  "POST /v1/ConnectSocialAccount",
  "POST /v1/CreateConnectLink",
  "POST /v1/CreateWorkspace",
  "POST /v1/DisconnectAdAccount",
  "POST /v1/DisconnectSocialAccount",
  "POST /v1/EraseWorkspace",
  "POST /v1/InviteMember",
  "POST /v1/IssueApiKey",
  "POST /v1/RecordReviewDecision",
  "POST /v1/RegisterWebhookEndpoint",
  "POST /v1/RejectAdChange",
  "POST /v1/RemoveMember",
  "POST /v1/RemovePaymentMethod",
  "POST /v1/RenameWorkspace",
  "POST /v1/ResumeSocialAccount",
  "POST /v1/ReviewPost",
  "POST /v1/RevokeApiKey",
  "POST /v1/RevokeConnectLink",
  "POST /v1/RevokeInvitation",
  "POST /v1/RevokeWebhookEndpoint",
  "POST /v1/RollbackAdChange",
  "POST /v1/SetXAnalyticsOptIn",
  "POST /v1/ads/change-sheets/{changeSheetId}/approve",
  "POST /v1/ads/change-sheets/{changeSheetId}/reject",
  "POST /v1/ads/change-sheets/{changeSheetId}/rollback",
  "POST /v1/ads/connections/sessions",
  "POST /v1/posts/{postId}/approve",
];

const EXCLUDED_SSE_OPERATIONS = [
  "GET /v1/WorkspaceAds/{key}/watch",
  "GET /v1/WorkspaceConnections/{key}/watch",
  "GET /v1/WorkspacePosts/{key}/watch",
];

const EXCLUDED_LOW_LEVEL_MEDIA_OPERATIONS = [
  "POST /v1/MarkMediaReady",
  "POST /v1/ReserveMediaUpload",
];

const collectOperations = (spec: typeof openapi): string[] => {
  const ops: string[] = [];

  for (const [routePath, pathItem] of Object.entries(spec.paths)) {
    for (const method of Object.keys(pathItem)) {
      if (HTTP_METHODS.has(method.toLowerCase())) {
        ops.push(`${method.toUpperCase()} ${routePath}`);
      }
    }
  }

  return ops.toSorted();
};

describe("package metadata and n8n verification invariants", () => {
  it("declares MIT license, zero runtime dependencies, and strict n8n metadata", () => {
    expect({
      authorEmail: pkg.author.email,
      hasRuntimeDeps: "dependencies" in pkg,
      license: pkg.license,
      n8nNodesApiVersion: pkg.n8n.n8nNodesApiVersion,
      name: pkg.name,
      peerDependencies: pkg.peerDependencies,
      strict: pkg.n8n.strict,
    }).toStrictEqual({
      authorEmail: "hello@peal.social",
      hasRuntimeDeps: false,
      license: "MIT",
      n8nNodesApiVersion: 1,
      name: "@peal-social/n8n-nodes-peal",
      peerDependencies: { "n8n-workflow": "*" },
      strict: true,
    });
    expect(pkg.keywords).toContain("n8n-community-node-package");
  });

  it("ships valid codex metadata and wires all 10 resources + 46 operations + 23 trigger events", () => {
    const peal = new Peal();
    const trigger = new PealTrigger();

    const resourceProp = peal.description.properties.find(
      (prop) => prop.name === "resource"
    );

    const operationProps = peal.description.properties.filter(
      (prop) => prop.name === "operation"
    );

    const totalOperations = operationProps.reduce(
      (sum, prop) => sum + (prop.options?.length ?? 0),
      0
    );

    expect({
      pealCodexNode: pealCodex.node,
      pealUsableAsTool: peal.description.usableAsTool,
      resourceCount: resourceProp?.options?.length,
      totalOperations,
      triggerCodexNode: triggerCodex.node,
      triggerEventCount: SUBSCRIBABLE_EVENT_TYPES.length,
      triggerUsableAsTool: trigger.description.usableAsTool,
    }).toStrictEqual({
      pealCodexNode: "@peal-social/n8n-nodes-peal.peal",
      pealUsableAsTool: true,
      resourceCount: 10,
      totalOperations: 46,
      triggerCodexNode: "@peal-social/n8n-nodes-peal.pealTrigger",
      triggerEventCount: 23,
      triggerUsableAsTool: undefined,
    });
  });
});

describe("Peal v2 OpenAPI 87/87 contract accounting", () => {
  it("accounts for every single one of the 87 Peal v2 OpenAPI operations with zero drift", () => {
    const specOperations = collectOperations(openapi);

    const accounted = [
      ...IMPLEMENTED_OPERATIONS,
      ...EXCLUDED_HUMAN_ONLY_OPERATIONS,
      ...EXCLUDED_SSE_OPERATIONS,
      ...EXCLUDED_LOW_LEVEL_MEDIA_OPERATIONS,
    ].toSorted();

    expect({
      excludedHumanOnly: EXCLUDED_HUMAN_ONLY_OPERATIONS.length,
      excludedLowLevelMedia: EXCLUDED_LOW_LEVEL_MEDIA_OPERATIONS.length,
      excludedSse: EXCLUDED_SSE_OPERATIONS.length,
      implemented: IMPLEMENTED_OPERATIONS.length,
      specTotal: specOperations.length,
    }).toStrictEqual({
      excludedHumanOnly: 36,
      excludedLowLevelMedia: 2,
      excludedSse: 3,
      implemented: 46,
      specTotal: 87,
    });
    expect(accounted).toStrictEqual(specOperations);
  });
});
