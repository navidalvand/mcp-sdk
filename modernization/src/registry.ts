import type { DiscoveryService } from '@nestjs/core';
import { operationOf, type Operation, type HandlerContext } from './decorators.js';
export type Entry = Readonly<{operation: Operation; invoke(input: unknown, context: HandlerContext): Promise<unknown>}>;
export type ProviderClass = Function;
type ProviderWrapper = { metatype?: Function | null; instance?: unknown; scope?: number; isDependencyTreeStatic?: () => boolean };
export class McpRegistry {
  readonly name: string;
  readonly #entries: readonly Entry[];
  constructor(name: string, selected: readonly ProviderClass[], wrappers: readonly ProviderWrapper[]) {
    if (!/^[a-zA-Z0-9._-]{1,128}$/.test(name)) throw new Error('Invalid registry name');
    if (new Set(selected).size !== selected.length) throw new Error('Duplicate provider selection');
    this.name = name;
    const entries: Entry[] = [];
    const names = new Set<string>(); const uris = new Set<string>();
    for (const provider of selected) {
      const matches = wrappers.filter(w => w.metatype === provider);
      if (matches.length !== 1 || !(matches[0].instance instanceof provider) || (matches[0].scope ?? 0) !== 0 || matches[0].isDependencyTreeStatic?.() === false)
        throw new Error('Selected MCP provider must be a unique singleton instance');
      const instance = matches[0].instance as object;
      const seen = new Set<string | symbol>();
      for (let proto: object | null = Object.getPrototypeOf(instance); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
        for (const key of Reflect.ownKeys(proto)) {
          if (seen.has(key)) continue;
          seen.add(key);
          const descriptor = Object.getOwnPropertyDescriptor(proto, key);
          if (!descriptor || typeof descriptor.value !== 'function') continue;
          const method = descriptor.value as Function;
          const operation = operationOf(method);
          if (!operation) continue;
          const { name: opName } = operation.options;
          if (!/^[a-zA-Z0-9._-]{1,128}$/.test(opName)) throw new Error('Invalid operation name');
          const id = operation.kind + ':' + opName;
          if (names.has(id)) throw new Error('Duplicate MCP operation: ' + id);
          names.add(id);
          if (operation.kind === 'resource') {
            const uri = new URL(operation.options.uri).href;
            if (uri !== operation.options.uri) throw new Error('Resource URI must be canonical');
            if (uris.has(uri)) throw new Error('Duplicate resource URI');
            uris.add(uri);
          }
          entries.push(Object.freeze({ operation, invoke: async (input: unknown, context: HandlerContext) => Reflect.apply(method, instance, [input, context]) as unknown }));
        }
      }
    }
    this.#entries = Object.freeze(entries);
  }
  static fromDiscovery(name: string, selected: readonly ProviderClass[], discovery: Pick<DiscoveryService, 'getProviders'>): McpRegistry {
    return new McpRegistry(name, selected, discovery.getProviders());
  }
  get entries(): readonly Entry[] { return this.#entries; }
}
