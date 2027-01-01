# Modern candidate (private, unreleased)

Reconstructed historical v1 is in a separate recovery workspace. This candidate implements a first v2 vertical slice with the official MCP server/client 2.6.0, NestJS 12.8.0 and Zod4. Current HTTP and stdio adapters are intentionally local-only; no public hosting, real token verification, or production-ready claim. Legacy session control is an isolated prerequisite, not connected to transport. See evidence and the recovery roadmap. `npm ci --ignore-scripts` and `npm test` run the candidate fixtures; the complete release gate remains open. Version is a local pre-release identifier only and must not be published. Historical Joow attribution preserved; original license notice is still pending.

Current verified qualification is in [STATUS.md](STATUS.md). MIT license and attribution details are preserved; never publish this work-in-progress version.

## Development and verification

Use Node 24 (minimum target >=22.14), npm, and the pinned dependency lock. Do not provide production credentials to a build.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run test:package
```

The test suite includes real protected Fetch MCP exchanges with locally generated JWTs, request deadlines and result limits, scope isolation, bounded session prerequisites, progress/cancellation, local-only transports, explicit composition, typed decorators and resource routing. The [decorated NestJS example](examples/README.md) runs using actual stdio client/server. Telemetry is opt-in via injected OTel tracer/meter; it emits only fixed operation-kind/outcome metrics/spans with root context and no exporter configuration. See [RELEASE-GATES.md](RELEASE-GATES.md) for what is still unverified and npm admission. Never put secrets in public capability metadata (tool/prompt titles, descriptions, resource URIs or schema metadata).

### Compatibility and OAuth

The default remains modern-only. `allowLegacyStateless: true` on the protected Fetch adapter enables authenticated stateless legacy fallback; a real original SDK 1.17.2 client is tested against it. Legacy session IDs are rejected on that route. See [RELEASE-GATES.md](RELEASE-GATES.md) for the separate historical fixture command and limitations. Optional `createOAuthResourceMetadata` provides static RFC 9728 metadata and standard 401 challenges, enforcing the configured resource and issuer; it never discovers a caller-supplied identity provider.

For an existing v1 consumer, see [MIGRATION.md](MIGRATION.md). Major-version API differences are deliberate and tested; the historical archive remains untouched.

For authenticated integration boundaries, see [protected Fetch fixture guidance](examples/PROTECTED.md) and the [quality gate matrix](QUALITY-GATES.md). Production integration remains gated; no real provider or public listener is configured.
