# Changelog

## 1.0.0

Complete rebuild for **Peal v2** and n8n Verified Community Node readiness.

### Breaking Changes

- **Peal v2 API base URL & paths**: Default API Base URL is now `https://api.peal.social` with `/v1/...` routes (replacing v1's `https://app.peal.social/api/v1`).
- **Node.js 24+**: Minimum supported Node.js version is now `>=24.0.0`.
- **Manual webhook registration in `Peal Trigger`**: Peal v2 enforces `HumanSessionRequired` (`403`) on `RegisterWebhookEndpoint` and `RevokeWebhookEndpoint`. `Peal Trigger` now uses a dedicated **Peal Webhook API** credential (`whsec_...` signing secret registered in Peal **Settings → Webhooks**) with local credential validation and zero API calls on activation/deactivation.
- **Credential testing & workspace discovery**: `Peal API` and `Peal OAuth2 API` test against `GET /v1/usage` and automatically discover `workspaceId` (with an optional **Workspace ID** credential field for restricted keys without `workspace:read`).

### Added

- **OAuth 2.1 PKCE credential (`Peal OAuth2 API`)**: Supports S256 PKCE, both Confidential (HTTPS) and Public / Localhost loopback clients, self-hosted API Base URLs, and optional custom scope overrides.
- **Full Peal v2 resource coverage (10 resources, 46 operations)**:
  - **Post**: Create (Draft / Publish Now / Schedule), Update, Get, Get Many (with `profileId` join & AI-agent Output modes), Validate, Schedule, Cancel, Submit for Review, Retry Failed Target.
  - **Media**: Upload (presigned single-PUT ≤90 MiB and S3 multipart >90 MiB with SHA-256 & abort-on-failure), Import from URL, Delete, Abort Upload, Renew Upload URLs.
  - **Connection**: Get, Get Many, Connect Bluesky (app password), Create/Get/Finalize Connect Session.
  - **Profile**: Create, Create or Update (Upsert), Get, Get Many (cursor paginated).
  - **Queue**: Get Slots, Configure Slots.
  - **Review**: Create Batch, Get Many, Revoke Batch.
  - **Analytics**: Get Account Metrics, Get Post Metrics (graceful `202` backfill pending support), Get Ad Metrics, Get Delta, Get Workspace Summary (Organic Only or Organic and Paid).
  - **Ad**: Get Accounts and Proposals, Propose Change Sheet, Propose Linked Ad Change (`ProposeAdChange`), Get Change Sheet.
  - **Webhook**: Get Many, Send Test Event, Replay Delivery.
  - **Workspace**: Get Usage, Get Entitlements, Get Members, Get API Keys and OAuth Apps, Get Capabilities.
- **Standard Webhooks verification in `Peal Trigger`**: Covers all 23 Peal v2 subscribable event types, multi-signature rotation, configurable replay tolerance (`0` disables timestamp check), synthetic test event handling (`webhook.test` and `data.synthetic: true`), and optional `profileId` / `socialAccountId` filtering.
- **Verification & E2E harness**: 87/87 OpenAPI contract accounting test, `@n8n/scan-community-package` gate, isolated tarball `smoke` check, and real `n8nio/n8n:2.50.20` Docker E2E suite against a live Peal v2 server.

## 0.3.5

- Last Peal v1 release (previously built from `peal-social/peal` `packages/peal-n8n`).

## 0.2.1

- **Channel → Get Many** returns one item per channel, and the channel pickers list the workspace's channels.
- A handle that already starts with `@` shows once in the pickers' descriptions.

## 0.2.0

- Published as `@peal-social/n8n-nodes-peal`, under Peal's npm organisation. `n8n-nodes-peal` 0.1.0 is deprecated: install the new name instead.

## 0.1.0

The first release.

- **Peal** node: create posts, get, list, reschedule, unschedule and cancel them; upload media; list channels. Usable as a tool by AI agents.
- **Peal Trigger** node: starts a workflow on Peal webhook events and checks each delivery's signature.
