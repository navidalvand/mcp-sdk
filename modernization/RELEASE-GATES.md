# Release admission checklist (unreleased WIP)

The `@petaproc/mcp-sdk` 2.0.0-recovery.0 fixture is `private: true`. Do not change that, stage publishing, tag a release, or deploy until the remaining mandatory checks are reviewed and the npm account is authorized.

## Evidence required
- **Historical compatibility:** original 36-file archive, SHA1/SHA512, 11 byte-identical reconstructed declarations, legacy runtime parity. Modern API intentionally changes the old default implicit routing; module and protected transport are explicit opt-in.
- **Functionality:** actual Nest decorator/provider discovery, isolated composition, resource templates, typed output, modern/legacy MCP client compatibility, HTTP and stdio, progress and cancellation, structured generic errors. Keep protocol versions pinned in tests and include SDK interoperability matrix, not just self-tests.
- **Security and operations:** canonical trusted identity, pinned real cryptographic JWT verification, scopes, per-operation authorization, bounded ingress/provider/output/session lifetimes, context privacy/telemetry, request and tenant isolation, graceful draining. Remaining gates include real issuer trust and key refresh/revocation policy, actual deployed TLS/host configuration, realistic network/load soak, hard isolation of non-cooperative providers, subscription/event design, legacy session transport qualification, responsible independent review. No live endpoint is authorized by this checklist.
- **Package:** strict TS, real decorated examples and negative compile fixtures, package include allowlist, clean packed consumer ESM import + TS compilation, dependency audits, tested documentation; verify license and attribution preserved in tarball. No historical release overwrite.
- **CI:** standard GitHub-hosted public-repository runners; verify exact commit and actual job test/install steps. No deployment or publishing from validation CI.

## npm authorization and trusted publishing
Registry owner listing confirms `navidalvand` (2027-01-01), but `npm whoami` on the engineering machine returned `ENEEDAUTH`. Never share a token in chat or commit credentials. When all release gates pass, authorized owner can verify:

```sh
npm whoami --registry=https://registry.npmjs.org
npm owner ls @petaproc/mcp-sdk --registry=https://registry.npmjs.org
npm view @petaproc/mcp-sdk version --registry=https://registry.npmjs.org
```

Prefer [official trusted publishing](https://docs.npmjs.com/trusted-publishers/): configure the existing package's trusted publisher for exact repository `navidalvand/mcp-sdk`, reviewed workflow filename and protected GitHub environment. Use a standard GitHub-hosted runner, Node >=22.14 and supported npm version, `id-token: write` and `contents: read` only in the separately authorized release job. Match package repository URL to the legitimate new repo; preserve upstream metadata in historical archive. Verify package version is new, provenance is accurate, and the tarball was reviewed. Prefer [staged publishing](https://docs.npmjs.com/staged-publishing/) with explicit maintainer 2FA approval where supported. No live publish workflow exists or is enabled here.

## Differentiation hypotheses (not popularity claims)
Official `@nestjs/mcp` and `@rekog/mcp-nest` already implement modern MCP/Nest primitives. PetaProc should earn adoption through verified v1 migration compatibility, deterministic named composition, explicit bounded/lifecycle-safe authorization integration, and privacy-preserving telemetry. Validate these in real developer integrations before claiming differentiation. Avoid copying competitors' assets, marketing claims, or implementation without license provenance.
