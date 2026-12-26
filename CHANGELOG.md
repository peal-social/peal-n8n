# Changelog

All notable changes to `@peal-social/n8n-nodes-peal` are documented here.

## 1.0.1

- Updated the Peal brand mark (`icons/peal.svg` and `icons/peal.dark.svg`) used by the **Peal** node, **Peal Trigger** node, all three Peal credentials, and the README header to the current three-ribbon Peal logo.

## 1.0.0

Rebuilt from the ground up for Peal v2 and n8n Verified Community Node review.

### Upgrading from 0.3.x

- **Update your API Base URL**: Peal v2 serves the API at `https://api.peal.social` (`/v1/...`), replacing `https://app.peal.social/api/v1`.
- **Switch `Peal Trigger` to a `Peal Webhook API` credential**: Peal v2 requires a signed-in workspace owner to register or remove webhooks in **Settings → Webhooks**. Copy your trigger's Webhook URL into Peal Settings, then save the `whsec_...` signing secret in n8n.
- **Check your Node.js version**: Node.js `24.0.0` or newer is now required.
- **Workspace discovery**: `Peal API` and `Peal OAuth2 API` test against `GET /v1/usage` and discover your workspace automatically. Set the optional **Workspace ID** credential field only if your key omits `workspace:read`.

### Added

- **OAuth 2.1 with PKCE (`Peal OAuth2 API`)**: Supports hosted confidential clients (`https://...`), local loopback public clients (`http://localhost:5678/...`), self-hosted API origins, and optional custom scopes.
- **10 resources and 46 operations on the `Peal` node**:
  - **Post**: Create (Draft, Publish Now, Schedule), Update (including clearing internal titles), Get, Get Many (with `profileId` join and `Output` modes), Validate, Schedule, Cancel, Submit for Review, Retry Failed Target.
  - **Media**: Upload (presigned single upload up to 90 MiB and S3 multipart above 90 MiB with SHA-256 verification and abort on interruption), Import from URL, Delete, Abort Upload, Renew Upload URLs.
  - **Connection**: Get, Get Many, Connect Bluesky (app password), Create / Get / Finalize Connect Session.
  - **Profile**: Create, Create or Update (Upsert by `externalId`), Get, Get Many.
  - **Queue**: Get Slots, Configure Slots.
  - **Review**: Create Batch, Get Many, Revoke Batch.
  - **Analytics**: Get Account Metrics, Get Post Metrics (handles HTTP `202` backfill pending), Get Ad Metrics, Get Delta (integer sequence cursor), Get Workspace Summary (`Organic Only` or `Organic and Paid`).
  - **Ad**: Get Accounts and Proposals, Get Change Sheet, Propose Change Sheet, Propose Linked Ad Change.
  - **Webhook**: Get Many, Send Test Event, Replay Delivery.
  - **Workspace**: Get Usage, Get Entitlements, Get Members, Get API Keys and OAuth Apps, Get Capabilities.
- **AI Agent readiness**: `usableAsTool: true` on the `Peal` node, `Simplified` / `Raw` / `Selected Fields` output modes on list and analytics operations, and safe expression coercion for `$fromAI` inputs.
- **Deterministic idempotent retries**: Supplying a **Command ID** derives deterministic IDs so retrying after a network timeout replays cleanly without creating duplicates.
- **Standard Webhooks verification in `Peal Trigger`**: Covers all 23 Peal v2 event types, secret rotation, configurable timestamp tolerance, synthetic test events, and optional `Profile ID` / `Social Account ID` filters.
- **Automated quality and verification harness**: 87/87 OpenAPI contract accounting tests, `@n8n/scan-community-package`, isolated tarball smoke test, and real `n8nio/n8n:2.50.20` Docker E2E suite against a live Peal v2 server.

## 0.3.5

- Final Peal v1 release (previously maintained in `peal-social/peal` under `packages/peal-n8n`).

## 0.2.1

- **Channel → Get Many** returns one item per channel, and channel pickers list the workspace's channels.
- Handles that already start with `@` show a single `@` in picker descriptions.

## 0.2.0

- Published as `@peal-social/n8n-nodes-peal` under Peal's npm organization (`n8n-nodes-peal` `0.1.0` deprecated).

## 0.1.0

- Initial release with **Peal** (posts, media, channels; usable as an AI Agent tool) and **Peal Trigger** (signed webhooks).
