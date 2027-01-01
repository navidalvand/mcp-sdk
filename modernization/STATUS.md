# Modernization status — 2027-01-01

This is an experimental, unreleased, `private: true` package candidate for review. It is not a production release. The original v1.0.0 artifact and historical reconstruction remain separate.

## Verified in isolated environment
- Stable registry versions: server/client 2.6.0, Node adapter 2.1.3, NestJS 12.8.0, Zod 4.6.7. TypeScript 5.9.3 strict compile. Node v24.24.0, npm 11.21.3.
- 25 tests passed: 3 core including explicitly pinned modern (2026-07-28) and legacy (2025-11-25) actual clients; 4 loopback HTTP/stdio transport including host/origin/request/concurrency controls; 16 isolated principal-bound leased session lifecycle tests; 2 integrated Nest discovery-to-real HTTP/stdio tests. Independent clean fixture repeated all 25.
- Real-client red-to-green regressions: sanitize Zod custom issue messages and undocumented top-level result keys. The intentionally returned protocol content is not a secret filter. Static resource context and prompt error behavior improved versus v1.
- Fresh offline npm ci from exact lock, full `npm test`, `npm pack --ignore-scripts`, a separate consumer installed packed ESM and imported exported symbols. Candidate tarball contains 16 files and no private backups. The package is private and not published.
- npm audit --omit=dev of modern pinned fixture returned zero advisories at test time; legacy historical fixture 8 (6 high, 2 moderate). This is dependency audit evidence, not comprehensive security certification.

## Mandatory open gates
Public authenticated transport and per-operation authorization, principal-integrated legacy compatibility transport, reaper configuration/request lease integration, real rate and output/deadline limits, typed resource templates, explicit composition beyond named isolated registries, notification/progress APIs, OpenTelemetry, graceful draining under adversarial workload, broader protocol/security/install/compatibility and performance tests, docs/examples, production-equivalent CI. No public deployment, package release, or 99/100 score claimed.

## Attribution
Original Joow/PetaProc v1 metadata and attribution preserved; no private backup material is in this candidate. New work explicitly MIT licensed at Navid's request; original license notice is still unavailable. No claim to exclusive original ownership.

Independent scope-only review after repair: core 92/100, isolated session prerequisite 95/100, local transports/integration 90/100. These are not overall release scores. Synthetic loopback benchmark (20 warm-up, 200 serial + 200 concurrency-8 valid calls, no assertion failures) recorded p95 2.57ms / 20.25ms respectively. One local sample only; not production throughput or capacity. Reproduce after build with `node tests/benchmark-local.mjs`; raw aggregate evidence in `evidence/modern-loopback-benchmark.json`.

## Second WIP batch
51/51 local tests passed across strict core, transport, session, integrated/composition, authorization, execution limits, request-scoped progress and protected Fetch interface. Independent review initially reproduced a POST subscription bypass and confirmed repaired positive method allowlist, bounded parsing, admission closure and authentication timeout retaining the slot until actual verifier settlement; orchestrator full re-run includes mismatched MCP method header denial. Scoped second-batch review 90/100. Protected handler is an in-process Fetch adapter with a synthetic injected verifier in tests; it does not bind a public listener or implement real IdP/JWT introspection. Operation list/call filtering, identity separation, progress and bounded output are exercised by actual concurrently scoped modern clients. Remaining: real token verification/revocation, slow-body/async schema wall-clock deadlines, per-tenant fairness, output envelope cap, subscription/event isolation, actual legacy session transport, resource templates, observability and full production security. Hard CPU/process isolation is not supplied. No production qualification or release.

Hosted first-batch CI: [legacy parity run 53161514696](https://github.com/navidalvand/mcp-sdk/actions/runs/53161514696) and [modern WIP run 53161516201](https://github.com/navidalvand/mcp-sdk/actions/runs/53161516201) passed their actual install/test steps. Second batch CI will be checked against its own pushed commit, not assumed from earlier runs.
