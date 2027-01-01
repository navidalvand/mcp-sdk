# Migration from PetaProc 1.0.0 (WIP)

The original distribution is preserved at the repository root. The reconstructed v1 baseline has byte-identical `.d.ts` exports and scoped behavioral parity. The modern package is an independent major-version candidate, not an in-place replacement or a published release. Avoid deploying v1 historical code as a new service.

| v1 concept | Modern candidate | Compatibility note |
|---|---|---|
| `McpModule.register({label, basePath, include})` | `McpModule.register({label,include,version})`, inject `mcpRegistryToken(label)` | No implicit route or listener. `include` required; empty exposes none. Use `handle.createServer()` only after Nest bootstrap. |
| `McpTool` with raw Zod shape | `McpTool({name,inputSchema:z.object(...)})` | Explicit typed Zod object; optional `outputSchema`. Generic decorated method is checked at compile time. |
| `McpResource({uri})` / `{template}` | `McpResource({uri})` or `McpResourceTemplate({template})` | Static URI userinfo prohibited; template profile permits one trailing unreserved segment, rejects overlap and ambiguous route patterns. URI/description are visible metadata. |
| `McpPrompt({argsSchema: rawShape})` | `McpPrompt({argsSchema:z.object(...)})` | Handler must return valid protocol prompt messages; only user/assistant roles. |
| `Mcp.text`, `Mcp.json`, `Mcp.resource`, `Mcp.prompt` | Return strings or official MCP protocol result objects | Keep structured outputs explicitly typed; result validation/limits can reject schema-altered data. |
| `McpContext.exec`, `Mcp.report`, arbitrary `Mcp.notify` | `HandlerContext.mcpReq` and `ctx.progress.reportProgress(value,total?)` | Request-bound cancellation and numeric progress; no raw request headers, credentials, or unrestricted notification interface. |
| `McpHttpGateway` stateful legacy default | `serveLocalHttp` development only, `createProtectedHandler` Fetch adapter | Modern stateless by default; `allowLegacyStateless:true` explicitly opts into authenticated 2025 fallback. Legacy session IDs and persistent event subscriptions rejected on this route. |
| logging service | optional `createObservability({tracer,meter})` | Fixed kind/outcome labels, bounded privacy surface, no default exporter or global provider. |

## Example (modern)

```ts
const Input = z.object({ name: z.string().min(1) });
@Injectable()
class Greeting {
  @McpTool({ name: 'greet', inputSchema: Input })
  greet(input: z.output<typeof Input>, ctx: HandlerContext) {
    if (ctx.mcpReq.signal.aborted) throw new Error('Cancelled');
    return `Hello, ${input.name}!`;
  }
}
```

See the complete [tested decorated Nest example](https://github.com/navidalvand/mcp-sdk/blob/modernization-wip/modernization/examples/nest-local.ts) for module registration and stdio lifecycle. The compatibility suite exercises the original actual 1.17.2 MCP client against modern default rejection and explicit stateless opt-in, plus a sessionful JSON-only test fixture. It does not by itself prove compatibility with applications that depend on the old Nest route mounting, session restore, vendor-specific auth, or legacy side effects. Keep rollout opt-in, migrate one service at a time, and test at the actual entry point before replacing a dependency.
