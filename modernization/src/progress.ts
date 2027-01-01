// New v2 request-scoped progress API (not recovered historical source).
import type { ServerContext, ProgressToken } from '@modelcontextprotocol/server';

export type ProgressContext = Readonly<{
    signal: AbortSignal;
    hasProgressToken: boolean;
    /** Reports strictly increasing numeric progress; false when unavailable/closed. */
    reportProgress(progress: number, total?: number): Promise<boolean>;
}>;

export type ProgressScope = Readonly<{
    context: ProgressContext;
    /** Call in the handler's finally; no new notifications may begin afterwards. */
    close(): void;
}>;

function tokenOf(value: unknown): ProgressToken | undefined {
    return (typeof value === 'string') ||
        (typeof value === 'number' && Number.isFinite(value)) ? value : undefined;
}

/**
 * Uses only the official SDK request-scoped notify, never global protocol sends.
 * Progress values must be finite and nonnegative. A supplied total is fixed
 * for the scope, and omitted totals reuse it. Numeric-only payloads avoid
 * accidental message/secret leakage. Sends are serialized and capped at 1000.
 * A notification already handed to the SDK cannot be recalled after abort.
 */
export function createProgressScope(request: Pick<ServerContext['mcpReq'], '_meta'|'signal'|'notify'>): ProgressScope {
    const token = tokenOf(request._meta?.progressToken);
    const signal = request.signal;
    let closed = false;
    let count = 0;
    let previous = -1;
    let fixedTotal: number | undefined;
    let pending = Promise.resolve();
    const context: ProgressContext = Object.freeze({
        signal,
        hasProgressToken: token !== undefined,
        async reportProgress(progress: number, total?: number): Promise<boolean> {
            if (closed || signal.aborted || token === undefined) return false;
            if (!Number.isFinite(progress) || progress < 0 || progress <= previous)
                throw new RangeError('Progress must increase');
            if (total !== undefined && (!Number.isFinite(total) || total < 0))
                throw new RangeError('Invalid progress total');
            if (fixedTotal !== undefined && total !== undefined && total !== fixedTotal)
                throw new RangeError('Progress total cannot change');
            const effectiveTotal = fixedTotal ?? total;
            if (effectiveTotal !== undefined && progress > effectiveTotal)
                throw new RangeError('Progress exceeds total');
            if (count >= 1000) throw new RangeError('Progress notification limit reached');
            previous = progress;
            fixedTotal = effectiveTotal;
            count++;
            const send = pending.then(async () => {
                if (closed || signal.aborted) return false;
                try {
                    await request.notify({ method: 'notifications/progress', params: {
                        progressToken: token, progress, ...(effectiveTotal === undefined ? {} : {total: effectiveTotal}),
                    }});
                    return true;
                } catch {
                    closed = true;
                    throw new Error('Progress notification failed');
                }
            });
            pending = send.then(() => undefined, () => undefined);
            return send;
        },
    });
    return Object.freeze({context, close: () => { closed = true; }});
}
