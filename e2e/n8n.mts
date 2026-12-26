import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const N8N_IMAGE =
  "n8nio/n8n:2.50.20@sha256:3c9a1d50887db9e6b4ba90cc68528c92ec0bf13527be0ad9ef3220434e456899";
const PACKAGE_DIR = process.cwd();
const DEFAULT_PEAL_MAIN =
  "/Users/maximebourmaud/Work/peal/packages/server/src/main.ts";

const pickFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();

    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();

      if (address === null || typeof address === "string") {
        server.close();
        reject(new Error("Could not allocate free TCP port"));
        return;
      }

      const { port } = address;

      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
        } else {
          resolve(port);
        }
      });
    });
  });

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const waitForHttp = async (
  url: string,
  label: string,
  timeoutMs = 120_000
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);

      if (res.ok) {
        return;
      }
    } catch {
      // keep polling until ready
    }

    await sleep(500);
  }

  throw new Error(`Timed out waiting for ${label} at ${url}`);
};

const signStandardWebhook = (
  secret: string,
  id: string,
  timestamp: number,
  body: string
): string => {
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const digest = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`, "utf8")
    .digest("base64");

  return `v1,${digest}`;
};

const runDocker = (args: string[]): string =>
  execFileSync("docker", args, { encoding: "utf8" }).trim();

const bootstrapN8nApiKey = async (n8nUrl: string): Promise<string> => {
  const setupRes = await fetch(`${n8nUrl}/rest/owner/setup`, {
    body: JSON.stringify({
      email: "e2e@northstar.example",
      firstName: "E2E",
      lastName: "Tester",
      password: "SyntheticE2ePassword!2026",
    }),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });

  if (!setupRes.ok) {
    throw new Error(
      `n8n owner setup failed (${setupRes.status}): ${await setupRes.text()}`
    );
  }

  const rawCookies = setupRes.headers.getSetCookie();
  const cookieHeader = rawCookies
    .map((entry) => entry.split(";")[0])
    .filter((entry) => entry.length > 0)
    .join("; ");

  const scopesRes = await fetch(`${n8nUrl}/rest/api-keys/scopes`, {
    headers: { Cookie: cookieHeader },
  });

  if (!scopesRes.ok) {
    throw new Error(
      `n8n scopes fetch failed (${scopesRes.status}): ${await scopesRes.text()}`
    );
  }

  const scopesPayload = (await scopesRes.json()) as { data?: string[] };
  const scopes = scopesPayload.data ?? [];

  const keyRes = await fetch(`${n8nUrl}/rest/api-keys`, {
    body: JSON.stringify({
      expiresAt: null,
      label: "peal-e2e",
      scopes,
    }),
    headers: {
      "Content-Type": "application/json",
      Cookie: cookieHeader,
    },
    method: "POST",
  });

  if (!keyRes.ok) {
    throw new Error(
      `n8n API key creation failed (${keyRes.status}): ${await keyRes.text()}`
    );
  }

  const keyPayload = (await keyRes.json()) as {
    data?: { rawApiKey?: string };
  };
  const apiKey = keyPayload.data?.rawApiKey;

  if (!apiKey) {
    throw new Error("n8n did not return rawApiKey");
  }

  return apiKey;
};

const n8nApi = async <T,>(
  n8nUrl: string,
  apiKey: string,
  method: string,
  apiPath: string,
  body?: unknown
): Promise<T> => {
  const res = await fetch(`${n8nUrl}/api/v1${apiPath}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      "X-N8N-API-KEY": apiKey,
    },
    method,
  });

  if (!res.ok) {
    throw new Error(
      `n8n API ${method} ${apiPath} failed (${res.status}): ${await res.text()}`
    );
  }

  return (await res.json()) as T;
};

const waitForExecution = async (
  n8nUrl: string,
  apiKey: string,
  workflowId: string,
  minCount: number
): Promise<{
  id: string;
  status: string;
  data?: {
    resultData?: {
      runData?: Record<
        string,
        Array<{
          data?: { main?: Array<Array<{ json: Record<string, unknown> }>> };
        }>
      >;
    };
  };
}> => {
  const deadline = Date.now() + 60_000;

  while (Date.now() < deadline) {
    const list = await n8nApi<{
      data: Array<{ id: string; status: string }>;
    }>(n8nUrl, apiKey, "GET", `/executions?workflowId=${workflowId}&limit=10`);

    if (list.data.length >= minCount) {
      const latest = list.data[0];

      if (
        latest &&
        (latest.status === "success" || latest.status === "error")
      ) {
        return await n8nApi(
          n8nUrl,
          apiKey,
          "GET",
          `/executions/${latest.id}?includeData=true`
        );
      }
    }

    await sleep(500);
  }

  throw new Error(
    `Timed out waiting for execution #${minCount} on workflow ${workflowId}`
  );
};

const postWebhookUntilRegistered = async (
  url: string,
  init: RequestInit,
  expectedStatus: number
): Promise<Response> => {
  const deadline = Date.now() + 20_000;

  while (Date.now() < deadline) {
    const res = await fetch(url, init);

    if (res.status === 404) {
      await sleep(500);
      continue;
    }

    if (res.status !== expectedStatus) {
      const text = await res.text();
      throw new Error(
        `Unexpected webhook status ${res.status} (expected ${expectedStatus}) at ${url}: ${text}`
      );
    }

    return res;
  }

  throw new Error(`Webhook ${url} stayed 404 past deadline`);
};

const main = async (): Promise<void> => {
  const runId = randomUUID().slice(0, 8);
  const volumeName = `peal-n8n-e2e-${runId}`;
  const containerName = `peal-n8n-e2e-${runId}`;
  const scratch = mkdtempSync(path.join(tmpdir(), `peal-n8n-e2e-${runId}-`));
  let pealProc: ChildProcess | undefined;

  try {
    // 1. Pack built community node tarball
    console.log(`[e2e] Packing @peal-social/n8n-nodes-peal...`);
    const tarballName = execFileSync(
      "npm",
      ["pack", "--pack-destination", scratch],
      { cwd: PACKAGE_DIR, encoding: "utf8" }
    )
      .trim()
      .split("\n")
      .at(-1);

    if (!tarballName) {
      throw new Error("npm pack failed to produce tarball");
    }

    chmodSync(scratch, 0o755);
    chmodSync(path.join(scratch, tarballName), 0o644);

    // 2. Install tarball into Docker volume at n8n community nodes path
    console.log(`[e2e] Installing tarball into Docker volume ${volumeName}...`);
    runDocker(["volume", "create", volumeName]);
    runDocker([
      "run",
      "--rm",
      "--user",
      "node",
      "--entrypoint",
      "sh",
      "-v",
      `${volumeName}:/home/node/.n8n`,
      "-v",
      `${scratch}:/pack:ro`,
      N8N_IMAGE,
      "-c",
      `mkdir -p /home/node/.n8n/nodes/node_modules/@peal-social/n8n-nodes-peal && tar -xzf /pack/${tarballName} -C /home/node/.n8n/nodes/node_modules/@peal-social/n8n-nodes-peal --strip-components=1`,
    ]);

    // 3. Start or connect to live Peal v2 server
    let pealUrlForContainer = process.env.PEAL_SERVER_URL;
    let pealUrlForHost = process.env.PEAL_SERVER_URL;

    if (!pealUrlForContainer) {
      const pealMain = process.env.PEAL_SERVER_MAIN ?? DEFAULT_PEAL_MAIN;

      if (!existsSync(pealMain)) {
        throw new Error(
          `Peal server entrypoint not found at ${pealMain}. Set PEAL_SERVER_URL or PEAL_SERVER_MAIN.`
        );
      }

      const pealPort = await pickFreePort();
      pealUrlForHost = `http://127.0.0.1:${pealPort}`;
      pealUrlForContainer = `http://host.docker.internal:${pealPort}`;

      console.log(
        `[e2e] Starting Peal v2 in-memory server on port ${pealPort}...`
      );
      pealProc = spawn("bun", ["run", pealMain], {
        cwd: path.dirname(path.dirname(pealMain)),
        env: {
          ...process.env,
          HOST: "0.0.0.0",
          NODE_ENV: "development",
          PEAL_API_URL: pealUrlForHost,
          PEAL_APP_URL: pealUrlForHost,
          PEAL_ENABLE_DEV_SEED: "true",
          PORT: String(pealPort),
        },
        stdio: ["ignore", "pipe", "pipe"],
      });

      pealProc.stderr?.on("data", (chunk: Buffer) => {
        const line = chunk.toString("utf8").trim();
        if (line.length > 0 && process.env.DEBUG_E2E === "1") {
          console.error(`[peal] ${line}`);
        }
      });

      await waitForHttp(`${pealUrlForHost}/healthz`, "Peal v2 server", 60_000);
      console.log(`[e2e] Peal v2 ready at ${pealUrlForHost}`);
    }

    // 4. Start n8n Docker container
    const n8nPort = await pickFreePort();
    const n8nUrl = `http://127.0.0.1:${n8nPort}`;

    console.log(
      `[e2e] Starting n8nio/n8n:2.50.20 container on port ${n8nPort}...`
    );
    runDocker([
      "run",
      "--detach",
      "--name",
      containerName,
      "--add-host",
      "host.docker.internal:host-gateway",
      "--publish",
      `127.0.0.1:${n8nPort}:5678`,
      "--volume",
      `${volumeName}:/home/node/.n8n`,
      "-e",
      "N8N_DIAGNOSTICS_ENABLED=false",
      "-e",
      "N8N_PERSONALIZATION_ENABLED=false",
      "-e",
      "N8N_SECURE_COOKIE=false",
      "-e",
      `WEBHOOK_URL=${n8nUrl}/`,
      N8N_IMAGE,
    ]);

    await waitForHttp(`${n8nUrl}/healthz/readiness`, "n8n container", 120_000);
    console.log(`[e2e] n8n ready at ${n8nUrl}`);

    // 5. Bootstrap n8n owner + API key + credentials
    const n8nApiKey = await bootstrapN8nApiKey(n8nUrl);
    const webhookSecret = `whsec_${randomBytes(24).toString("base64")}`;

    const pealCred = await n8nApi<{ id: string }>(
      n8nUrl,
      n8nApiKey,
      "POST",
      "/credentials",
      {
        data: {
          apiKey: "peal_dev_agent",
          server: pealUrlForContainer,
          workspaceId: "",
        },
        name: "Peal E2E API",
        type: "pealApi",
      }
    );

    const webhookCred = await n8nApi<{ id: string }>(
      n8nUrl,
      n8nApiKey,
      "POST",
      "/credentials",
      {
        data: {
          signingSecret: webhookSecret,
        },
        name: "Peal E2E Webhook",
        type: "pealWebhookApi",
      }
    );

    console.log(
      `[e2e] Created credentials pealApi=${pealCred.id}, pealWebhookApi=${webhookCred.id}`
    );

    // 6. Action Workflow E2E: Usage -> Capabilities -> Profile Upsert -> Profile Get Many -> Queue Configure -> Queue Get -> Posts Get Many -> Post Validate
    const actionHookPath = `peal-actions-${runId}`;
    const actionWorkflow = await n8nApi<{ id: string }>(
      n8nUrl,
      n8nApiKey,
      "POST",
      "/workflows",
      {
        connections: {
          "Get Capabilities": {
            main: [[{ index: 0, node: "Upsert Profile", type: "main" }]],
          },
          "Get Many Profiles": {
            main: [[{ index: 0, node: "Configure Queue", type: "main" }]],
          },
          "Configure Queue": {
            main: [[{ index: 0, node: "Get Queue", type: "main" }]],
          },
          "Get Queue": {
            main: [[{ index: 0, node: "Get Many Posts", type: "main" }]],
          },
          "Get Many Posts": {
            main: [[{ index: 0, node: "Validate Post", type: "main" }]],
          },
          "Get Usage": {
            main: [[{ index: 0, node: "Get Capabilities", type: "main" }]],
          },
          "Upsert Profile": {
            main: [[{ index: 0, node: "Get Many Profiles", type: "main" }]],
          },
          "Validate Post": {
            main: [[{ index: 0, node: "Cancel Missing Post", type: "main" }]],
          },
          Webhook: {
            main: [[{ index: 0, node: "Get Usage", type: "main" }]],
          },
        },
        name: `Peal v2 Actions E2E ${runId}`,
        nodes: [
          {
            id: "1",
            name: "Webhook",
            parameters: {
              httpMethod: "POST",
              path: actionHookPath,
            },
            position: [0, 0],
            type: "n8n-nodes-base.webhook",
            typeVersion: 2,
            webhookId: `wh-${runId}`,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "2",
            name: "Get Usage",
            parameters: {
              authentication: "pealApi",
              operation: "getUsage",
              resource: "workspace",
            },
            position: [220, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "3",
            name: "Get Capabilities",
            parameters: {
              authentication: "pealApi",
              operation: "getCapabilities",
              resource: "workspace",
            },
            position: [440, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "4",
            name: "Upsert Profile",
            parameters: {
              additionalFields: {
                timeZone: "America/New_York",
              },
              authentication: "pealApi",
              displayName: "Northstar E2E Customer",
              externalId: `ext_${runId}`,
              operation: "upsert",
              resource: "profile",
            },
            position: [660, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "5",
            name: "Get Many Profiles",
            parameters: {
              authentication: "pealApi",
              filters: { externalId: `ext_${runId}` },
              limit: 50,
              operation: "getMany",
              outputMode: "raw",
              resource: "profile",
              returnAll: false,
            },
            position: [880, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "6",
            name: "Configure Queue",
            parameters: {
              additionalFields: { consistency: "strong" },
              authentication: "pealApi",
              operation: "configureSlots",
              resource: "queue",
              slots: {
                slot: [
                  { dayOfWeek: 1, hour: 9, minute: 30 },
                  { dayOfWeek: 3, hour: 14, minute: 0 },
                ],
              },
              timeZone: "America/New_York",
            },
            position: [1100, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "7",
            name: "Get Queue",
            parameters: {
              authentication: "pealApi",
              operation: "getSlots",
              resource: "queue",
            },
            position: [1320, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "8",
            name: "Get Many Posts",
            parameters: {
              authentication: "pealApi",
              filters: {},
              limit: 50,
              operation: "getMany",
              outputMode: "simplified",
              resource: "post",
              returnAll: false,
            },
            position: [1540, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "9",
            name: "Validate Post",
            parameters: {
              additionalFields: {},
              authentication: "pealApi",
              operation: "validate",
              platforms: ["linkedin", "bluesky"],
              resource: "post",
              text: "Hello from real n8n Docker E2E against Peal v2!",
            },
            position: [1760, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
          {
            continueOnFail: true,
            credentials: {
              pealApi: { id: pealCred.id, name: "Peal E2E API" },
            },
            id: "10",
            name: "Cancel Missing Post",
            onError: "continueRegularOutput",
            parameters: {
              additionalFields: {},
              authentication: "pealApi",
              operation: "cancel",
              postId: { mode: "id", value: "post_missing_e2e" },
              resource: "post",
            },
            position: [1980, 0],
            type: "@peal-social/n8n-nodes-peal.peal",
            typeVersion: 1,
          },
        ],
        settings: {},
      }
    );

    await n8nApi(
      n8nUrl,
      n8nApiKey,
      "POST",
      `/workflows/${actionWorkflow.id}/activate`
    );

    await postWebhookUntilRegistered(
      `${n8nUrl}/webhook/${actionHookPath}`,
      {
        body: JSON.stringify({ trigger: "e2e" }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      },
      200
    );

    const actionExec = await waitForExecution(
      n8nUrl,
      n8nApiKey,
      actionWorkflow.id,
      1
    );

    if (actionExec.status !== "success") {
      throw new Error(
        `Action workflow failed: ${JSON.stringify(actionExec, null, 2)}`
      );
    }

    const runData = actionExec.data?.resultData?.runData ?? {};
    const usageOut = runData["Get Usage"]?.[0]?.data?.main?.[0]?.[0]?.json;
    const profilesOut =
      runData["Get Many Profiles"]?.[0]?.data?.main?.[0]?.[0]?.json;
    const queueOut = runData["Get Queue"]?.[0]?.data?.main?.[0]?.[0]?.json;
    const postsOut = runData["Get Many Posts"]?.[0]?.data?.main?.[0]?.[0]?.json;
    const validateOut =
      runData["Validate Post"]?.[0]?.data?.main?.[0]?.[0]?.json;

    const cancelErrorOut =
      runData["Cancel Missing Post"]?.[0]?.data?.main?.[0]?.[0]?.json;

    if (usageOut?.workspaceId !== "ws_northstar") {
      throw new Error(
        `Unexpected Get Usage output: ${JSON.stringify(usageOut)}`
      );
    }

    if (profilesOut?.externalId !== `ext_${runId}`) {
      throw new Error(
        `Unexpected Get Many Profiles output: ${JSON.stringify(profilesOut)}`
      );
    }

    if (!Array.isArray(queueOut?.slots) || queueOut.slots.length !== 2) {
      throw new Error(
        `Unexpected Get Queue output: ${JSON.stringify(queueOut)}`
      );
    }

    if (postsOut?.postId !== "post_seed_1") {
      throw new Error(
        `Unexpected Get Many Posts output: ${JSON.stringify(postsOut)}`
      );
    }

    if (validateOut === undefined) {
      throw new Error("Validate Post returned empty output");
    }

    const cancelErrMsg =
      typeof cancelErrorOut?.error === "string" ? cancelErrorOut.error : "";

    if (!cancelErrMsg.includes("Post was not found")) {
      throw new Error(
        `Unexpected 422 error-path output (expected formatted PostNotFound): ${JSON.stringify(cancelErrorOut)}`
      );
    }

    if (JSON.stringify(actionExec).includes("peal_dev_agent")) {
      throw new Error("Execution payload leaked API key token!");
    }

    console.log(
      `[e2e] Action workflow PASSED: 9 live Peal v2 nodes executed cleanly (ws_northstar, profile ext_${runId}, 2 queue slots, post_seed_1, validation ok, 422 PostNotFound formatted without secret leak)`
    );

    // 7. PealTrigger E2E: Signed HMAC-SHA256 verification, 401 tamper rejection, 200 filtered ignore, synthetic test event, real post.published event
    const triggerWebhookId = `peal-trig-${runId}`;
    const triggerWorkflow = await n8nApi<{ id: string }>(
      n8nUrl,
      n8nApiKey,
      "POST",
      "/workflows",
      {
        connections: {},
        name: `Peal v2 Trigger E2E ${runId}`,
        nodes: [
          {
            credentials: {
              pealWebhookApi: {
                id: webhookCred.id,
                name: "Peal E2E Webhook",
              },
            },
            id: "1",
            name: "Peal Trigger",
            parameters: {
              events: ["post.published"],
              options: {
                acceptTestEvents: true,
                timestampToleranceSeconds: 300,
              },
              triggerOn: "specific",
            },
            position: [0, 0],
            type: "@peal-social/n8n-nodes-peal.pealTrigger",
            typeVersion: 1,
            webhookId: triggerWebhookId,
          },
        ],
        settings: {},
      }
    );

    await n8nApi(
      n8nUrl,
      n8nApiKey,
      "POST",
      `/workflows/${triggerWorkflow.id}/activate`
    );

    const triggerUrl = `${n8nUrl}/webhook/${triggerWebhookId}/webhook`;
    const nowSec = Math.floor(Date.now() / 1000);

    // 7a. Invalid / tampered signature -> 401
    await postWebhookUntilRegistered(
      triggerUrl,
      {
        body: JSON.stringify({
          data: { postId: "post_tampered", workspaceId: "ws_northstar" },
          event_id: "evt_tampered",
          timestamp: nowSec,
          type: "post.published",
        }),
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "msg_tampered",
          "webhook-signature": "v1,invalidSignatureBase64==",
          "webhook-timestamp": String(nowSec),
        },
        method: "POST",
      },
      401
    );
    console.log(`[e2e] PealTrigger 401 tampered signature rejection PASSED`);

    // 7b. Valid signature for unselected event -> 200 { ignored: true }
    const ignoredBody = JSON.stringify({
      data: {
        contentType: "image/png",
        mediaId: "med_1",
        workspaceId: "ws_northstar",
      },
      event_id: "evt_ignored",
      timestamp: nowSec,
      type: "media.ready",
    });
    const ignoredRes = await postWebhookUntilRegistered(
      triggerUrl,
      {
        body: ignoredBody,
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "msg_ignored",
          "webhook-signature": signStandardWebhook(
            webhookSecret,
            "msg_ignored",
            nowSec,
            ignoredBody
          ),
          "webhook-timestamp": String(nowSec),
        },
        method: "POST",
      },
      200
    );
    const ignoredJson = (await ignoredRes.json()) as { ignored?: boolean };
    if (ignoredJson.ignored !== true) {
      throw new Error(
        `Expected { ignored: true } for unselected event, got: ${JSON.stringify(ignoredJson)}`
      );
    }
    console.log(`[e2e] PealTrigger 200 unselected event ignore PASSED`);

    // 7c. Valid signed synthetic test event -> triggers execution #1
    const syntheticBody = JSON.stringify({
      data: {
        endpointId: "wh_e2e_1",
        synthetic: true,
        workspaceId: "ws_northstar",
      },
      event_id: "whd_test_e2e_1",
      timestamp: nowSec,
      type: "analytics.synced",
    });
    await postWebhookUntilRegistered(
      triggerUrl,
      {
        body: syntheticBody,
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "whd_test_e2e_1",
          "webhook-signature": signStandardWebhook(
            webhookSecret,
            "whd_test_e2e_1",
            nowSec,
            syntheticBody
          ),
          "webhook-timestamp": String(nowSec),
        },
        method: "POST",
      },
      200
    );

    const syntheticExec = await waitForExecution(
      n8nUrl,
      n8nApiKey,
      triggerWorkflow.id,
      1
    );
    const syntheticOut =
      syntheticExec.data?.resultData?.runData?.["Peal Trigger"]?.[0]?.data
        ?.main?.[0]?.[0]?.json;
    const syntheticMeta = syntheticOut?._webhook as
      | { synthetic?: boolean; verified?: boolean }
      | undefined;

    if (
      syntheticExec.status !== "success" ||
      syntheticMeta?.verified !== true ||
      syntheticMeta?.synthetic !== true
    ) {
      throw new Error(
        `Unexpected synthetic trigger output: ${JSON.stringify(syntheticOut)}`
      );
    }
    console.log(`[e2e] PealTrigger signed synthetic test event PASSED`);

    // 7d. Valid signed real post.published event -> triggers execution #2
    const realBody = JSON.stringify({
      data: { postId: "post_e2e_live", workspaceId: "ws_northstar" },
      event_id: "evt_live_1",
      timestamp: nowSec,
      type: "post.published",
    });
    await postWebhookUntilRegistered(
      triggerUrl,
      {
        body: realBody,
        headers: {
          "Content-Type": "application/json",
          "webhook-id": "msg_live_1",
          "webhook-signature": signStandardWebhook(
            webhookSecret,
            "msg_live_1",
            nowSec,
            realBody
          ),
          "webhook-timestamp": String(nowSec),
        },
        method: "POST",
      },
      200
    );

    const realExec = await waitForExecution(
      n8nUrl,
      n8nApiKey,
      triggerWorkflow.id,
      2
    );
    const realOut =
      realExec.data?.resultData?.runData?.["Peal Trigger"]?.[0]?.data
        ?.main?.[0]?.[0]?.json;
    const realMeta = realOut?._webhook as
      | { id?: string; synthetic?: boolean; verified?: boolean }
      | undefined;

    if (
      realExec.status !== "success" ||
      realOut?.type !== "post.published" ||
      realMeta?.verified !== true ||
      realMeta?.synthetic !== false ||
      realMeta?.id !== "msg_live_1"
    ) {
      throw new Error(
        `Unexpected live trigger output: ${JSON.stringify(realOut)}`
      );
    }

    console.log(`[e2e] PealTrigger signed post.published delivery PASSED`);
    console.log(`[e2e] ALL REAL N8N DOCKER E2E CHECKS PASSED!`);
  } finally {
    if (pealProc !== undefined) {
      pealProc.kill("SIGTERM");
    }

    try {
      runDocker(["rm", "--force", containerName]);
    } catch {
      // ignore cleanup error if container never started
    }

    try {
      runDocker(["volume", "rm", "--force", volumeName]);
    } catch {
      // ignore cleanup error
    }

    rmSync(scratch, { force: true, recursive: true });
  }
};

await main();
