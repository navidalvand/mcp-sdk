# Modern candidate (private, unreleased)

Reconstructed historical v1 is in a separate recovery workspace. This candidate implements a first v2 vertical slice with the official MCP server/client 2.6.0, NestJS 12.8.0 and Zod4. Current HTTP and stdio adapters are intentionally local-only; no public hosting, real token verification, or production-ready claim. Legacy session control is an isolated prerequisite, not connected to transport. See evidence and the recovery roadmap. `npm ci --ignore-scripts` and `npm test` run the candidate fixtures; the complete release gate remains open. Version is a local pre-release identifier only and must not be published. Historical Joow attribution preserved; original license notice is still pending.

Current verified qualification is in [STATUS.md](STATUS.md). MIT license and attribution details are preserved; never publish this work-in-progress version.
