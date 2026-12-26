# Contributing to `@peal-social/n8n-nodes-peal`

Bug reports, documentation improvements, and pull requests are welcome.

## Local setup

You need Node.js 24+ and pnpm 12+.

```bash
pnpm install
pnpm run dev
```

`pnpm run dev` starts a local n8n instance with the Peal nodes loaded and hot reload enabled.

## Checks to run before opening a pull request

```bash
pnpm run fix         # auto-fix oxlint and format with oxfmt
pnpm run check       # oxfmt --check, oxlint, and n8n-node lint
pnpm run typecheck   # TypeScript checks for source and tests
pnpm run test        # Vitest unit, trigger, and OpenAPI contract suites
pnpm run build       # Build dist/ via n8n-node build
pnpm run scan        # n8n Verified Community Node security scanner
pnpm run smoke       # Pack tarball, install in isolation, load all entries
```

## Guidelines

- Keep runtime `dependencies` at zero so the package remains eligible for n8n Cloud verification.
- Never add inline lint or TypeScript suppressions (`eslint-disable`, `oxlint-disable`, `@ts-ignore`, `@ts-expect-error`, `as any`). `@n8n/scan-community-package` ignores inline ESLint comments.
- Do not modify `eslint.config.mjs`.
- Use synthetic data in all tests and examples (no real customer accounts, tokens, or secrets).
- Include tests for every bug fix or new operation.
- Update `README.md` and `CHANGELOG.md` whenever user-facing behavior changes.

## License

Contributions are licensed under the [MIT License](LICENSE.md).
