<p align="center">
  <img src="https://raw.githubusercontent.com/peal-social/peal-n8n/main/icons/peal.svg" alt="Peal" width="64" height="64" />
</p>

<h1 align="center">@peal-social/n8n-nodes-peal</h1>

<p align="center">
  Official <a href="https://peal.social">Peal</a> nodes for <a href="https://n8n.io">n8n</a>. Publish to eight social networks from one workflow, upload images and videos, pull organic and paid analytics, propose ad changes for owner approval, and start workflows from Peal webhooks.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@peal-social/n8n-nodes-peal"><img src="https://img.shields.io/npm/v/%40peal-social%2Fn8n-nodes-peal" alt="npm version" /></a>
  <a href="https://github.com/peal-social/peal-n8n/actions/workflows/ci.yml"><img src="https://github.com/peal-social/peal-n8n/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/peal-social/peal-n8n/blob/main/LICENSE.md"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/node-%3E%3D24-brightgreen" alt="Node.js 24+" /></a>
</p>

<p align="center">
  <a href="#installation">Installation</a> ·
  <a href="#credentials">Credentials</a> ·
  <a href="#operations">Operations</a> ·
  <a href="#use-peal-with-an-ai-agent">AI Agent tool</a> ·
  <a href="#compatibility">Compatibility</a> ·
  <a href="#troubleshooting">Troubleshooting</a> ·
  <a href="#resources">Resources</a>
</p>

---

This package adds two nodes to n8n:

- **Peal** runs actions against your Peal workspace (and works directly as an n8n AI Agent tool).
- **Peal Trigger** starts workflows when Peal delivers a signed webhook event.

[Peal](https://peal.social) connects LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Meta Ads, and Google Ads behind one workspace and one API. You can use Peal Cloud or point the node at your own self-hosted Peal server.

## Prerequisites

- A Peal workspace on [peal.social](https://app.peal.social/onboarding/welcome) (free or paid) or a self-hosted Peal v2 instance.
- n8n Cloud or a self-hosted n8n 2.x instance running Node.js 24 or newer.

## Installation

### n8n Cloud

1. Open your workflow canvas and open the **Nodes** panel.
2. Search for **Peal**.
3. Select **Install** to add `@peal-social/n8n-nodes-peal` to your workspace.

If community nodes are hidden on your n8n Cloud instance, an instance owner can enable verified community nodes in the n8n Cloud Admin Panel.

### Self-hosted n8n (Editor UI)

1. Go to **Settings → Community Nodes**.
2. Select **Install a community node**.
3. Enter `@peal-social/n8n-nodes-peal`, confirm the community node notice, and select **Install**.

### Self-hosted n8n (Docker / npm)

```bash
npm install @peal-social/n8n-nodes-peal
```

Follow the [n8n community nodes installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) if you load custom packages through `N8N_CUSTOM_EXTENSIONS`.

## Credentials

Pick the authentication method that fits your workflow. Action nodes use either **Peal API** or **Peal OAuth2 API**. **Peal Trigger** uses **Peal Webhook API**.

### Peal API (API key)

Use an API key for scheduled automations, back-office syncs, and AI agents with scoped permissions.

1. Sign in to Peal as a workspace owner and open **Settings → API Keys → Create API key**.
2. Choose only the scopes this workflow needs (`workspace:read`, `workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`).
3. In n8n, create a **Peal API** credential:
   - Paste your `peal_sk_...` token into **API Key**.
   - Leave **API Base URL** set to `https://api.peal.social` for Peal Cloud, or enter your self-hosted origin without `/v1`.
   - Leave **Workspace ID** blank so n8n discovers it automatically. Only fill in **Workspace ID** if you intentionally removed `workspace:read` from the key (for example, an `ads:read`-only key).

### Peal OAuth2 API (OAuth 2.1 with PKCE)

Use OAuth when you prefer a browser consent flow over a long-lived API key.

1. In n8n, create a **Peal OAuth2 API** credential and copy the **OAuth Redirect URL**.
2. In Peal, open **Settings → OAuth** and register an app with that exact redirect URL.
3. Choose **Client Type** in n8n:
   - **Confidential (HTTPS Redirect)** for hosted n8n instances (`https://...`). Paste both your Client ID and Client Secret.
   - **Public / Localhost (PKCE Only)** for local instances (`http://localhost:5678/...`), where Peal issues a public client with no secret.
4. Apps created in **Settings → OAuth** receive `workspace:read` and `workspace:write`, which match the credential defaults. If you registered an OAuth client with extra scopes (`offline_access`, `workspace:publish`, `ads:read`, `ads:propose`) through the enterprise OAuth API or Dynamic Client Registration, turn on **Use Custom Scopes** and list the scopes granted to that client.
5. Select **Connect my account** and choose one Peal workspace on the consent screen.

### Peal Webhook API (for Peal Trigger)

**Peal Trigger** verifies incoming webhook signatures locally and does not need a workspace API key.

1. Add **Peal Trigger** to your workflow and copy its **Production** (or **Test**) Webhook URL.
2. In Peal, open **Settings → Webhooks** as a workspace owner and register that HTTPS URL for the events you want.
3. Copy the `whsec_...` signing secret Peal shows once and save it in a **Peal Webhook API** credential in n8n.

## Operations

### Peal (Action node)

The **Peal** node supports 10 resources and 46 operations:

| Resource       | What you can do                                                                                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Post**       | Create a draft, publish right away, or schedule across multiple accounts; update, get, or list posts (including filtering by customer profile); validate text and media before publishing; schedule, cancel, submit for review, or retry a failed target.                  |
| **Media**      | Upload binary files from an upstream node directly to presigned storage (single upload up to 90 MiB, automatic multipart upload above 90 MiB with SHA-256 verification), import from a public HTTPS URL, delete an asset, abort an upload, or renew multipart upload URLs. |
| **Connection** | Get or list connected social accounts, connect a Bluesky account with an app password, and create, inspect, or finalize customer connect sessions.                                                                                                                         |
| **Profile**    | Create, upsert by your own external ID, get, or list customer profiles.                                                                                                                                                                                                    |
| **Queue**      | Read or replace a workspace's weekly posting slots.                                                                                                                                                                                                                        |
| **Review**     | Create shareable client review batches, list existing batches, or revoke a review link.                                                                                                                                                                                    |
| **Analytics**  | Pull organic account metrics, organic post metrics (including graceful handling while a backfill is still running), paid ad metrics, incremental sync deltas, and organic or combined workspace summaries.                                                                 |
| **Ad**         | Inspect connected ad accounts and proposals, read a Change Sheet, propose a new Change Sheet, or propose a linked ad change tied to a post or campaign for owner approval.                                                                                                 |
| **Webhook**    | List registered webhook endpoints, send a synthetic test event, or replay a failed delivery.                                                                                                                                                                               |
| **Workspace**  | Check workspace usage, plan entitlements, members and roles, API keys and OAuth apps, and enabled platform capabilities.                                                                                                                                                   |

Some actions stay in the Peal web app by design: approving posts, approving or rolling back paid ad Change Sheets, connecting or disconnecting OAuth social and ad accounts, registering or revoking webhooks, managing team roles, and billing. Peal requires an interactive browser session for those actions, so they are intentionally excluded from API automation.

### Peal Trigger (Webhook node)

- Listens for **All Events** or any combination of Peal's **23 event types** (`post.*`, `review.*`, `social_account.*`, `connection.*`, `media.ready`, `ad_change.*`, `analytics.synced`).
- Verifies every delivery with Standard Webhooks HMAC-SHA256 signatures (`webhook-id`, `webhook-timestamp`, `webhook-signature`), supporting secret rotation and configurable replay tolerance.
- Returns HTTP `401` for missing, invalid, or expired signatures, and HTTP `200` (`{ "ignored": true }`) for valid deliveries that do not match your selected events or filters so Peal does not retry them.
- Accepts synthetic test events from Peal Settings or **Webhook → Send Test Event** while **Accept Test Events** is enabled (on by default).
- Optionally filters deliveries by `Profile ID` or `Social Account ID`.

## Use Peal with an AI Agent

The **Peal** action node can be attached directly to an n8n **AI Agent** node as a tool.

- Keep agent responses compact by leaving **Output** set to **Simplified** (or **Selected Fields**) on `Get Many` and analytics list operations. Entity IDs are always preserved so the agent can chain follow-up calls.
- Give the agent a scoped API key without `workspace:publish` (for example `workspace:read`, `workspace:write`, `ads:read`, `ads:propose`). That way the agent can draft posts, upload media, pull analytics, and propose ad changes while a person still signs off on publishing and ad spend in Peal.

## Example workflows

### Upload an image and schedule a post

1. Add an **HTTP Request** node (Response Format: **File**, Output Field: `data`) to download an image.
2. Add **Peal → Media → Upload** with **Input Data Field Name** set to `data`. It returns a `mediaId`.
3. Add **Peal → Post → Create**, pick your LinkedIn and Bluesky accounts, attach `{{ $json.mediaId }}` with alt text, set **Publish Mode** to **Schedule**, and pick a date and IANA time zone such as `America/New_York`.

### React when a post goes live

1. Start with **Peal Trigger** set to **Specific Events → Post: Published** and your **Peal Webhook API** credential.
2. Add **Peal → Post → Get** using `{{ $json.data.postId }}` to load the full post and live permalinks.
3. Send a message to your team chat or propose a paid boost with **Peal → Ad → Propose Linked Ad Change** so a workspace owner can review it in Peal.

### Pull daily analytics into a warehouse

1. Start with a **Schedule Trigger** node.
2. Call **Peal → Analytics → Get Delta** passing the previous `nextCursor` (start from `0` on the first run).
3. Write the updated organic account, organic post, and paid ad rows into your database, then store the new `nextCursor` for the next run.

## Compatibility

| Requirement              | Supported                                                  |
| ------------------------ | ---------------------------------------------------------- |
| **n8n**                  | 2.x and newer (tested against `n8n 2.50.20` in Docker E2E) |
| **Node.js**              | `>= 24.0.0`                                                |
| **Hosting**              | n8n Cloud and self-hosted n8n                              |
| **Peal API**             | Peal v2 (`https://api.peal.social` or self-hosted Peal v2) |
| **Runtime dependencies** | None (0 external runtime packages)                         |

## Troubleshooting

- **Credential test fails with 401 or 403:** Confirm the API key is active in Peal **Settings → API Keys** and the **API Base URL** has no `/v1` suffix. The built-in credential test calls `GET /v1/usage` and requires the `workspace:read` scope; for restricted keys without `workspace:read` (such as an `ads:read`-only key), enter **Workspace ID** manually, save despite the `403` test warning, and verify by running a node.
- **OAuth returns `invalid_scope`:** Apps created in Peal **Settings → OAuth** only allow `workspace:read` and `workspace:write`. Leave **Use Custom Scopes** off unless your OAuth client was explicitly registered with additional scopes.
- **Peal Trigger returns `401` on webhook deliveries:** Make sure you pasted the full `whsec_...` signing secret from Peal **Settings → Webhooks**, check that your server clock is accurate (or adjust **Timestamp Tolerance (Seconds)** in **Options**), and confirm no reverse proxy modifies the raw JSON body before it reaches n8n.
- **Post Metrics returns `backfillPending: true`:** Peal accepted the request with HTTP `202` and is syncing historical metrics in the background. Wait briefly and run the node again.
- **"Human browser session required":** Peal blocks API keys and OAuth tokens from running owner-only actions (such as approving ad spend or registering webhooks). Complete that step in the Peal web app.

## Resources

- [Peal n8n Integration Guide](https://peal.social/docs/developers/n8n)
- [Peal API Authentication](https://peal.social/docs/developers/authentication)
- [Peal Webhooks Guide](https://peal.social/docs/developers/webhooks)
- [n8n Community Nodes Documentation](https://docs.n8n.io/integrations/community-nodes/)
- [Report a bug or request a feature](https://github.com/peal-social/peal-n8n/issues)
- [Security Policy](https://github.com/peal-social/peal-n8n/blob/main/SECURITY.md)

## Version history

See [CHANGELOG.md](https://github.com/peal-social/peal-n8n/blob/main/CHANGELOG.md) for full release notes.

- **1.0.1**: Updated the Peal brand mark across both nodes, all credentials, and the README.
- **1.0.0**: Rebuilt for Peal v2 (`https://api.peal.social`), OAuth 2.1 with PKCE, 10 resources (46 operations), presigned single and multipart media uploads, AI Agent tool output modes, and Standard Webhooks verification across all 23 event types.
- **0.3.5**: Final Peal v1 release.

## Local development

Requires Node.js 24+ and pnpm 12+. See [CONTRIBUTING.md](https://github.com/peal-social/peal-n8n/blob/main/CONTRIBUTING.md) before opening a pull request.

```bash
pnpm install
pnpm run check       # oxfmt, oxlint, and n8n-node lint
pnpm run typecheck   # TypeScript checks for source and tests
pnpm run test        # Vitest unit, trigger, and OpenAPI contract suites
pnpm run build       # Build dist/ via n8n-node build
pnpm run scan        # Run @n8n/scan-community-package
pnpm run smoke       # Pack tarball, install in isolation, load every entrypoint
pnpm run e2e         # Run real n8n Docker E2E against a local Peal v2 server
```

## License

[MIT](https://github.com/peal-social/peal-n8n/blob/main/LICENSE.md)
