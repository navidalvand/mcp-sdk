# Quality gates — evidence, not a release score

| Gate | State | Evidence / remaining limitation |
|---|---|---|
| Original v1 archive | PASS scoped | SHA-1/SHA-512 match; all 36 files; original source copyright notice unavailable. |
| v1 reconstructed API | PASS scoped | Eleven declarations byte-identical; strict build; 5+5 independent original/reconstructed tests. Not full semantic equivalence. |
| Modern contracts and examples | PASS scoped | Strict compile, real decorators and negative type assertions, named Nest bootstrap lifecycle, typed tools/prompts/resources/templates, actual stdio example. |
| Modern local transports | PASS scoped | Actual modern SDK clients over loopback HTTP and stdio, bounded ingress/response, graceful close; public TLS/hosting not qualified. |
| Legacy interoperability | PASS scoped | Original v1.17.2 client verified with opt-in stateless 2025-06-18; modern 2026-07-28 default, no session IDs on stateless route. Sessionful fixture distinct. |
| Authentication / scope | PASS synthetic, HOLD deployment | Real JOSE-generated keys, issuer/audience/client/time and pinned key checks, per-principal filtering and protected Fetch; real issuer key provisioning/rotation/revocation and deployed TLS missing. |
| OAuth discovery | PASS scoped | Official static resource metadata/challenge with exact resource/issuer alignment. Live authorization server integration not verified. |
| Execution / resources | PASS scoped, HOLD hard isolation | Deadlines, bounded JSON/output/wire, admission retained until actual settlement, fixed-window per-principal quotas; synchronous CPU hard isolation, distributed fairness and pre-auth DoS strategy remain deployment concerns. |
| Observability | PASS scoped | Opt-in OTel API, fixed kind/outcome, root context and no raw payload/identity/token/exceptions. No exporter configured; live privacy/compliance not certified. |
| Session lifecycle | PASS prerequisite only | Cryptographic IDs, owner-bound leases/expiry/drain, bounded wait; full authenticated streaming/distributed session lifecycle not certified. |
| Dependency audit | PASS snapshot modern | Modern exact production dependency graph returned zero advisories at test time; legacy historical fixture has 8, not a supported production dependency graph. |
| Package install | PASS scoped | Exact clean lock, private pack allowlist, separate ESM import and decorated consumer TS compile. Package remains private:true, no new version registered. |
| Benchmark | PASS bounded smoke | 400 loopback calls and 640 protected same-process JWT calls with verified results and drained counts; no production sustainable capacity claim. |
| Hosted CI | PASS previous exact batch | Third-batch push 62098a8 passed actual install/test/pack steps. Verify each new commit separately. |
| Production rollout | HOLD | No public service, real identity provider, deployment, full load soak, compliance, or independent end-to-end production gate. |
| npm publication | HOLD | Registry-listed owner navidalvand, unauthenticated npm CLI (ENEEDAUTH), trusted publisher not configured; no overwrite, no new release. |

Scope-limited independent reviews have reached 95/100 for tested slices. Overall 99/100 release target is not established; no score can override a mandatory HOLD. Update these rows only with dated exact-commit evidence.
