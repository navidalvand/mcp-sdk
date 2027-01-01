# Recovery record — 2027-01-01

- Original: https://github.com/joow/mcp-sdk, published gitHead c77d1299b3de21c7f23521a4e5181014472df3b1. Remote access not yet verified (original public lookup unavailable; authenticated API rate limit). Do not infer repository deletion.
- Registry: https://registry.npmjs.org/@petaproc%2Fmcp-sdk; release timestamp 2025-09-16T20:08:34.554Z; author Joow; publisher and listed maintainer navidalvand; MIT declared. Authenticated publish rights not yet established.
- Archive 59,368 bytes: SHA-1 `03fbb7493daf5ad73d563eabcb031dfc4ce1b8fc`, SHA-512 base64 `F3UvV6eY9TSW40263XP7k4yslYwfRu94532uBjgSEN82H0bHIYHmiIFDc/v8PfRb30pB1c0JqKkso6afV2FxHg==`. Verified both before extracting only 36 regular files (214,990 bytes) with path confinement. See evidence/recovery-manifest.json.
- Original distribution is unmodified. 11 source maps lack sourcesContent. Two earlier private source snapshots located and retained outside this candidate; no private material included. They are not confirmed as the exact released commit.
- Reconstructed source derived from public JS and declarations. Eleven generated d.ts files match original bytes. TypeScript 5.7.3 strict compile succeeds; five fixture tests per original/reconstruction, independently repeated. E2E covers official SDK in-memory plus real NestJS loopback HTTP. This is scoped compatibility evidence, not exhaustive equivalence.
- No separate LICENSE file was included in published archive though README explicitly says MIT. Original copyright notice remains unavailable; the user explicitly directed MIT publication of this recovered public MIT-declared distribution and new reconstruction. `ATTRIBUTION.md` preserves known authorship and explains the missing notice. Private source snapshots are excluded, and no claim of exclusive ownership is made.

## Reproduce fixture
Use Node >=22, an isolated environment with no secret credentials, a writable tmp directory and verified npm access. From candidate root:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run verify:legacy
```

The fixture's dependencies are pinned from the historical declared minimum versions, not a recovered original dependency lock. `verify:legacy` verifies the archive, builds reconstructed source in strict mode and compares declarations byte-for-byte; tests both original and reconstructed entrypoint. See logs for actual execution. Do not publish from this fixture.
