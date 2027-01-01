import type { DiscoveryService } from '@nestjs/core';
import { operationOf, type Operation, type HandlerContext, type ResourceOptions, type ResourceTemplateOptions } from './decorators.js';
export type Entry = Readonly<{operation: Operation; invoke(input: unknown, context: HandlerContext): Promise<unknown>}>;
export type ProviderClass = Function;
type ProviderWrapper = { metatype?: Function | null; instance?: unknown; scope?: number; isDependencyTreeStatic?: () => boolean };
type ResourcePattern = {kind:'static';value:string}|{kind:'template';prefix:string;variable:string};
/** URI (including query), title and description are advertised capability metadata.
 * Never put secrets in resource metadata; URI userinfo is forbidden. */
export function parseResourcePattern(options: ResourceOptions|ResourceTemplateOptions): ResourcePattern {
  if ('uri' in options) {
    const parsed=new URL(options.uri);
    const uri=parsed.href;
    if(parsed.username || parsed.password)throw new Error('Resource URI userinfo is forbidden');
    if (uri !== options.uri || /[{}]/.test(uri)) throw new Error('Resource URI must be canonical');
    return {kind:'static',value:uri};
  }
  const match = /^(.*\/)\{([A-Za-z][A-Za-z0-9_]*)\}$/.exec(options.template);
  if (!match || /[{}%?#]/.test(match[1])) throw new Error('Unsupported resource template; expected one trailing path segment');
  const [_,prefix,variable]=match;
  const sample=new URL(prefix+'sample');
  if (sample.href !== prefix+'sample' || !sample.hostname || sample.username || sample.password || !sample.pathname.endsWith('/sample'))
    throw new Error('Resource template must have canonical authority and path');
  return {kind:'template',prefix,variable};
}
export function addResourcePattern(patterns: ResourcePattern[], options: ResourceOptions|ResourceTemplateOptions) {
  const pattern=parseResourcePattern(options);
  for(const other of patterns){
    if(pattern.kind==='static' && other.kind==='static'){
      if(pattern.value===other.value) throw new Error('Duplicate resource URI');
    } else if(pattern.kind==='template' && other.kind==='template'){
      if(pattern.prefix.startsWith(other.prefix)||other.prefix.startsWith(pattern.prefix)) throw new Error('Overlapping resource templates');
    } else {
      const t=pattern.kind==='template'?pattern:other as Extract<ResourcePattern,{kind:'template'}>;
      const u=pattern.kind==='static'?pattern:other as Extract<ResourcePattern,{kind:'static'}>;
      if(u.value.startsWith(t.prefix)) throw new Error('Overlapping static resource and resource template');
    }
  }
  patterns.push(pattern);
}
export class McpRegistry {
  readonly name: string;
  readonly #entries: readonly Entry[];
  constructor(name: string, selected: readonly ProviderClass[], wrappers: readonly ProviderWrapper[]) {
    if (!/^[a-zA-Z0-9._-]{1,128}$/.test(name)) throw new Error('Invalid registry name');
    if (new Set(selected).size !== selected.length) throw new Error('Duplicate provider selection');
    this.name = name;
    const entries: Entry[] = [];
    const names = new Set<string>(); const patterns:ResourcePattern[]=[];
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
          if(operation.kind==='resource') addResourcePattern(patterns,operation.options);
          entries.push(Object.freeze({ operation, invoke: async (input: unknown, context: HandlerContext) => {
            if(operation.kind==='resource' && 'template' in operation.options){
              const {uri,variables}=input as {uri:URL;variables:Readonly<Record<string,string>>};
              return Reflect.apply(method,instance,[uri,variables,context]) as unknown;
            }
            return Reflect.apply(method, instance, [input, context]) as unknown;
          }}));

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
