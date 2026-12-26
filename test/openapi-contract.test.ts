import { describe, expect, it } from "vitest";

import openapi from "../contract/openapi.json";
import pealCodex from "../nodes/Peal/Peal.node.json";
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

  it("ships valid codex metadata for Peal and PealTrigger", () => {
    expect({
      pealCodexDocsCount: pealCodex.resources.primaryDocumentation.length,
      pealCodexNode: pealCodex.node,
      triggerCodexDocsCount: triggerCodex.resources.primaryDocumentation.length,
      triggerCodexNode: triggerCodex.node,
    }).toStrictEqual({
      pealCodexDocsCount: 1,
      pealCodexNode: "@peal-social/n8n-nodes-peal.peal",
      triggerCodexDocsCount: 1,
      triggerCodexNode: "@peal-social/n8n-nodes-peal.pealTrigger",
    });
  });
});

describe("Peal v2 OpenAPI contract snapshot", () => {
  it("contains all 87 Peal v2 OpenAPI operations across 86 paths", () => {
    const pathCount = Object.keys(openapi.paths).length;
    const operations = collectOperations(openapi);

    expect({
      apiVersion: openapi.info.version,
      operationCount: operations.length,
      pathCount,
    }).toStrictEqual({
      apiVersion: "2.0.0",
      operationCount: 87,
      pathCount: 86,
    });
    expect(
      [
        "GET /v1/usage",
        "GET /v1/capabilities",
        "POST /v1/CreatePost",
        "POST /v1/media/uploads",
        "POST /v1/ads/change-sheets",
      ].every((op) => operations.includes(op))
    ).toBeTruthy();
  });
});
