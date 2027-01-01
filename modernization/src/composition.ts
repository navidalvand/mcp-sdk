// Explicit, deterministic composition of selected capabilities; no implicit exposure.
import { addResourcePattern,parseResourcePattern,type Entry, type McpRegistry } from './registry.js';
export type CapabilityRegistry = Readonly<Pick<McpRegistry,'name'|'entries'>>;
export type SubserverSelection = Readonly<{registry: CapabilityRegistry; include: readonly string[]}>;
const idOf = (entry: Entry) => `${entry.operation.kind}:${entry.operation.options.name}`;
export function composeRegistries(name: string, children: readonly SubserverSelection[]): CapabilityRegistry {
    if (!/^[a-zA-Z0-9._-]{1,128}$/.test(name)) throw new Error('Invalid registry name');
    const childNames=new Set<string>(), ids=new Set<string>(), patterns:ReturnType<typeof parseResourcePattern>[]=[];
    const entries: Entry[]=[];
    for (const {registry, include} of children) {
        if (registry.name===name || childNames.has(registry.name)) throw new Error('Duplicate or self-named subserver');
        childNames.add(registry.name);
        const selected=new Set(include);
        if (selected.size!==include.length) throw new Error('Duplicate capability selection');
        const available=new Map<string,Entry>();
        for (const entry of registry.entries) {
            const id=idOf(entry);if(available.has(id))throw new Error('Duplicate subserver capability');available.set(id,entry);
        }
        // Selection order is explicit and independent of provider discovery order.
        for (const id of include) {
            const entry=available.get(id);if(!entry)throw new Error('Unknown subserver capability');
            if(ids.has(id))throw new Error('Duplicate composed capability');ids.add(id);
            if(entry.operation.kind==='resource'){
                try{addResourcePattern(patterns,entry.operation.options);}catch(error){if(error instanceof Error && error.message==='Duplicate resource URI')throw new Error('Duplicate composed resource URI');throw error;}
            }
            entries.push(entry);
        }
    }
    return Object.freeze({name, entries:Object.freeze(entries)});
}
