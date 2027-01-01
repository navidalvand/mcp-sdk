# Local decorated NestJS example

This intentionally local-only example uses the **actual TypeScript decorators**, a Nest application context, named `McpModule.register()` and explicit singleton provider selection and the official MCP v2 transports. It never uses a real identity provider, external API, credential or public host.

From `modernization/` after a clean dependency install:

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build:example
npm run test:example
```

The automated example test launches the compiled server in a separate process and exercises it with the official modern MCP client. For a stdio client configure command `node` and argument `dist-example/examples/nest-local.js` (absolute path recommended), with cwd `modernization`. Use `node dist-example/examples/nest-local.js --http` only for local development; it binds `127.0.0.1` on an ephemeral port printed to stderr. Stop with Ctrl-C. It has no production authentication and must not be reverse-proxied to the public internet.

Use a trusted OAuth verifier and the protected-handler policy for authenticated application integration, after the remaining production qualification gates. Never log access tokens or put unverified caller identity in a context object.

Unlike v1, the modern module registers no HTTP routes/listeners automatically. Obtain the named handle via `mcpRegistryToken(label)` after bootstrap, then explicitly bind a transport.
