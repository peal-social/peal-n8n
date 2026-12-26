# @peal-social/n8n-nodes-peal

Official n8n community node package for [Peal](https://peal.social) — schedule and publish social media posts across 8 networks, upload media, manage customer profiles, queues, review batches, organic and paid analytics, propose human-approved paid ads Change Sheets, and start workflows from Standard Webhooks-signed Peal events.

- **Verified-ready**: MIT licensed, zero runtime dependencies, strict `@n8n/node-cli` + `@n8n/scan-community-package` compliance, and `usableAsTool: true` AI-agent support on the action node.
- **Peal v2 native**: Targets `https://api.peal.social` (`/v1/...`), supports both Workspace API Keys and OAuth 2.1 with S256 PKCE, automatic `workspaceId` discovery (`GET /v1/usage`) with optional override for restricted keys, presigned single-PUT and multipart (>90 MiB) S3 media uploads, and manual Standard Webhooks verification in `Peal Trigger`.

## Installation

### n8n Cloud & Self-Hosted (Community Nodes UI)

1. Open **Settings → Community Nodes** in n8n.
2. Select **Install a community node**.
3. Enter `@peal-social/n8n-nodes-peal` and confirm.

### Self-Hosted Docker

Requires Node.js 24+ and n8n 2.x+:

```bash
npm install @peal-social/n8n-nodes-peal
```

## Credentials

This package provides three credentials:

### 1. Peal API (`pealApi`)

Best for server-to-server workflows and scheduled automations.

1. In Peal, open **Settings → API Keys → Create API key** (workspace owner required).
2. Choose scopes matching your workflow (`workspace:read`, `workspace:write`, `workspace:publish`, `ads:read`, `ads:propose`).
3. In n8n, create a **Peal API** credential:
   - **API Key**: paste your `peal_sk_...` token.
   - **API Base URL**: leave `https://api.peal.social` for Peal Cloud, or enter your self-hosted origin without `/v1`.
   - **Workspace ID (Optional)**: leave blank for automatic discovery via `GET /v1/usage` (requires `workspace:read`). Set this explicitly only when using a restricted key that omits `workspace:read` (for example, an `ads:read`-only key).

### 2. Peal OAuth2 API (`pealOAuth2Api`)

Supports Peal's OAuth 2.1 authorization server (`/.well-known/oauth-authorization-server`) with S256 PKCE.

1. Copy the **OAuth Redirect URL** from n8n's **Peal OAuth2 API** credential dialog.
2. In Peal, open **Settings → OAuth** and register an OAuth app with that exact redirect URL.
   _(OAuth apps created in Peal **Settings → OAuth** are granted `workspace:read` and `workspace:write`, matching the credential's default scopes so connection succeeds out of the box.)_
3. Choose **Client Type** in n8n:
   - **Confidential (HTTPS Redirect)** for hosted n8n instances (`https://...`), pasting both **Client ID** and **Client Secret**.
   - **Public / Localhost (PKCE Only)** for local loopback redirect URLs (`http://localhost:5678/...`), where Peal issues a public client with no client secret.
4. If your OAuth app was registered via Peal's enterprise OAuth API or Dynamic Client Registration (`POST /api/auth/oauth2/register`) with additional scopes such as `offline_access`, `workspace:publish`, `ads:read`, or `ads:propose`, toggle **Use Custom Scopes** and enter the exact space-separated scopes allowed by that client.
5. Click **Connect my account** and select the single Peal workspace to bind to the grant.

### 3. Peal Webhook API (`pealWebhookApi`)

Used by **Peal Trigger** to verify Standard Webhooks HMAC-SHA256 signatures without requiring a workspace API key.

1. Add a **Peal Trigger** node to your workflow and copy its **Production** (or **Test**) Webhook URL.
2. In Peal, open **Settings → Webhooks** as a workspace owner and register that HTTPS URL for the events you want.
   _(Peal v2 enforces `HumanSessionRequired` on webhook registration and revocation, so API keys and OAuth tokens cannot auto-register endpoints.)_
3. Copy the signing secret (`whsec_...`) shown once by Peal and save it in a **Peal Webhook API** credential in n8n.

## Nodes & Operations

### Peal (Action Node — AI Agent Tool Enabled)

`Peal` exposes **10 resources** and **46 operations** covering every API-key and OAuth-callable Peal v2 endpoint:

| Resource       | Operations                                                                                                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Post**       | Create (Draft, Publish Now, or Schedule), Update, Get, Get Many (with `profileId` connection join & Output modes), Validate, Schedule, Cancel, Submit for Review, Retry Failed Target |
| **Media**      | Upload (presigned single-PUT ≤90 MiB & S3 multipart >90 MiB with SHA-256 + automatic abort on error), Import from URL, Delete, Abort Upload, Renew Upload URLs                        |
| **Connection** | Get, Get Many, Connect Bluesky (app password), Create Connect Session, Get Connect Session, Finalize Connect Session                                                                  |
| **Profile**    | Create, Create or Update (Upsert by `externalId`), Get, Get Many (cursor paginated)                                                                                                   |
| **Queue**      | Get Slots, Configure Slots                                                                                                                                                            |
| **Review**     | Create Batch, Get Many, Revoke Batch                                                                                                                                                  |
| **Analytics**  | Get Account Metrics, Get Post Metrics (handles `202` backfill pending cleanly), Get Ad Metrics, Get Delta, Get Workspace Summary (Organic Only or Organic and Paid)                   |
| **Ad**         | Get Accounts and Proposals, Propose Change Sheet, Propose Linked Ad Change (with `linkedPostId` / `campaignId`), Get Change Sheet                                                     |
| **Webhook**    | Get Many, Send Test Event, Replay Delivery                                                                                                                                            |
| **Workspace**  | Get Usage, Get Entitlements, Get Members, Get API Keys and OAuth Apps, Get Capabilities                                                                                               |

> **Human-only safety boundary:** Actions such as approving posts, approving/rejecting/undoing paid ads Change Sheets, connecting/disconnecting OAuth social or ad accounts, registering/revoking webhooks, managing team roles, and billing always require an interactive browser session in Peal (`HumanSessionRequired`) and are intentionally excluded from API automation.

### Peal Trigger (Webhook Trigger Node)

- Verifies every incoming delivery with **Standard Webhooks HMAC-SHA256** (`webhook-id`, `webhook-timestamp`, `webhook-signature` with `whsec_` base64 key decoding, space-separated multi-signature rotation, and configurable timestamp replay tolerance).
- Rejects missing, tampered, or stale signatures with HTTP `401`.
- Returns HTTP `200` (`{ "ignored": true }`) for valid deliveries that do not match the selected event or ID filters so Peal does not retry or dead-letter them.
- Supports **All Events** or any combination of Peal's **23 subscribable event types** (`post.*`, `review.*`, `social_account.*`, `connection.*`, `media.ready`, `ad_change.*`, `analytics.synced`).
- Supports **Accept Test Events** (`webhook.test` and `data.synthetic: true` from Peal Settings or **Webhook → Send Test Event**), bypassing `profileId` / `socialAccountId` filters while enabled.

## Example Workflows

### 1. Upload Media and Schedule a Multi-Platform Post

1. **HTTP Request** (Response Format: File, Output Property: `data`) fetches an image (`northstar-launch.png`).
2. **Peal (`Media → Upload`)** uploads the binary file from `Input Data Field Name: data` directly to presigned storage and outputs `mediaId`.
3. **Peal (`Post → Create`)** selects LinkedIn and Bluesky accounts, attaches `{{ $json.mediaId }}` with alt text, sets **Publish Mode** to `Schedule`, and schedules the post in `America/New_York`.

### 2. Notify Slack or Trigger Follow-Up When a Post Publishes

1. **Peal Trigger** listens on **Trigger On: Specific Events → `Post: Published`** with your **Peal Webhook API** credential.
2. **Peal (`Post → Get`)** loads the full post details for `{{ $json.data.postId }}`.
3. Downstream nodes log permalinks or kick off paid-boost proposals via **Peal (`Ad → Propose Linked Ad Change`)** for human owner approval in Peal.

### 3. Use Peal as an AI Agent Tool

Because **Peal** sets `usableAsTool: true`, attach it directly to an n8n **AI Agent** node:

- Use **Output: Simplified** or **Selected Fields** on `Get Many` operations to keep token usage small while always preserving entity IDs.
- Give the agent a scoped API key (for example `workspace:read`, `workspace:write`, `ads:read`, `ads:propose` without `workspace:publish`) so drafts and ad Change Sheets always wait for human review in Peal.

## Local Development & Verification

Requires Node.js 24+ and pnpm 12+.

```bash
pnpm install
pnpm run check       # oxfmt --check && oxlint && n8n-node lint
pnpm run typecheck   # tsc --noEmit && tsc --noEmit -p test
pnpm run test        # vitest run (unit + trigger + OpenAPI 87/87 contract tests)
pnpm run build       # n8n-node build
pnpm run scan        # scan-community-package .
pnpm run smoke       # packs tarball, installs in isolation, verifies 0 runtime deps & loads all entries
pnpm run e2e         # real n8nio/n8n Docker container against live Peal v2 server
```

## Documentation & Support

- [Peal n8n Integration Guide](https://peal.social/docs/developers/n8n)
- [Peal API Authentication](https://peal.social/docs/developers/authentication)
- [Peal Webhooks Guide](https://peal.social/docs/developers/webhooks)
- [Issues](https://github.com/peal-social/peal-n8n/issues)

## License

[MIT](LICENSE.md)
