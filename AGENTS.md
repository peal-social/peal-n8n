# @peal-social/n8n-nodes-peal

Official MIT-licensed n8n community node package for Peal v2 (`https://api.peal.social`, `/v1/...`).

## Invariants

- **License**: `MIT` (`LICENSE.md`), zero runtime `dependencies`, `peerDependencies: { "n8n-workflow": "*" }`.
- **n8n strict mode**: Never modify `eslint.config.mjs` (must remain the exact `@n8n/node-cli/eslint` export).
- **Security & Cloud verification**: Zero `process.env`, zero `fs` or `child_process` imports in `credentials/` or `nodes/` (`node:crypto` is allowed). Keep unauthenticated presigned S3 PUT calls isolated in `nodes/Peal/transport/presigned-upload.ts` (never call `getCredentials()` in the same function scope as `httpRequest()`).
- **No inline lint/type suppressions**: Fix root causes rather than disabling `oxlint`, `eslint`, or TypeScript rules (`@n8n/scan-community-package` runs ESLint with `allowInlineConfig: false`).
- **Contract parity**: `contract/openapi.json` snapshots Peal v2's OpenAPI 3.1.0 contract; `test/openapi-contract.test.ts` enforces 87/87 endpoint accounting.

## Verification Gate

```bash
pnpm run check
pnpm run typecheck
pnpm run test
pnpm run build
pnpm run scan
pnpm run smoke
pnpm run e2e
```
