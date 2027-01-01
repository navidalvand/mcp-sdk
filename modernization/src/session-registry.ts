/**
 * New isolated legacy (session-based) protocol prerequisite.
 * Not wired into MCP transport; the current protocol defaults to stateless.
 */
import { randomBytes } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';

export type SessionRegistryOptions = Readonly<{
  maxSessions: number;
  ttlMs: number;
  /** Bounds each close/expire/shutdown wait (does not interrupt a disposer). */
  drainTimeoutMs?: number;
  maxLeasesPerSession?: number;
  /** Monotonic milliseconds; use a deterministic fake clock for tests. */
  now?: () => number;
}>;

export type SessionLease<T> = Readonly<{ value: T; release: () => void }>;

type Entry<T> = {
  principal: string;
  value: T;
  expiresAt: number;
  dispose: (value: T) => void | Promise<void>;
  leaseCount: number;
  onDrained?: () => void;
};

export class SessionCapacityError extends Error {
  constructor() {
    super('Session capacity exhausted');
    this.name = 'SessionCapacityError';
  }
}

export class SessionDrainTimeoutError extends Error {
  constructor() {
    super('Session drain deadline elapsed; cleanup may still be pending');
    this.name = 'SessionDrainTimeoutError';
  }
}

export class SessionRegistry<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly disposing = new AsyncLocalStorage<boolean>();
  private readonly closing = new Set<Promise<void>>();
  // Unknown teardown state consumes capacity until process/operator recovery.
  private readonly failedDisposals: unknown[] = [];
  private readonly maxSessions: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly drainTimeoutMs: number;
  private readonly maxLeasesPerSession: number;
  private lastTime = -Infinity;
  private shutdownPromise: Promise<void> | undefined;
  private stopped = false;

  constructor(options: SessionRegistryOptions) {
    if (!Number.isSafeInteger(options.maxSessions) || options.maxSessions < 1 ||
        !Number.isSafeInteger(options.ttlMs) || options.ttlMs < 1) {
      throw new RangeError('maxSessions and ttlMs must be positive safe integers');
    }
    const timeout = options.drainTimeoutMs ?? 5000;
    const maxLeases = options.maxLeasesPerSession ?? 16;
    // Node timers clamp values over signed 32-bit milliseconds to 1 ms.
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647 ||
        !Number.isSafeInteger(maxLeases) || maxLeases < 1) {
      throw new RangeError('Invalid drain timeout or lease limit');
    }
    this.drainTimeoutMs = timeout;
    this.maxLeasesPerSession = maxLeases;
    this.maxSessions = options.maxSessions;
    this.ttlMs = options.ttlMs;
    this.now = options.now ?? (() => performance.now());
  }

  private time(): number {
    const now = this.now();
    // Reject invalid/backward clocks rather than accidentally extending a session.
    if (!Number.isFinite(now) || now < this.lastTime) {
      throw new Error('Invalid monotonic session clock');
    }
    this.lastTime = now;
    return now;
  }

  /** Capacity includes pending disposals. Expiration never silently evicts a live entry. */
  create(principal: string, value: T, dispose: (value: T) => void | Promise<void>): string {
    if (this.stopped) throw new Error('Session registry is stopped');
    if (typeof principal !== 'string' || principal.length === 0 || !principal.trim()) {
      throw new TypeError('An authenticated principal is required');
    }
    if (typeof dispose !== 'function') throw new TypeError('A session disposer is required');
    if (this.size >= this.maxSessions) throw new SessionCapacityError();
    const expiresAt = this.time() + this.ttlMs;
    if (!Number.isFinite(expiresAt)) throw new Error('Invalid expiration');
    let id: string;
    do { id = randomBytes(32).toString('base64url'); } while (this.entries.has(id));
    this.entries.set(id, { principal, value, expiresAt, dispose, leaseCount: 0 });
    return id;
  }

  /**
   * Caller must authenticate principal; an acquired value is valid only until release.
   * Always release in finally after the entire request/stream finishes. A lost
   * lease consumes capacity; timeout never authorizes disposing an active lease.
   */
  acquire(id: string, principal: string): SessionLease<T> | undefined {
    if (this.stopped) return undefined;
    const entry = this.entries.get(id);
    if (!entry || entry.principal !== principal || this.time() >= entry.expiresAt ||
        entry.leaseCount >= this.maxLeasesPerSession) {
      return undefined;
    }
    entry.leaseCount++;
    let released = false;
    return Object.freeze({
      value: entry.value,
      release: () => {
        if (released) return;
        released = true;
        entry.leaseCount--;
        if (entry.leaseCount === 0) entry.onDrained?.();
      },
    });
  }

  // Remove synchronously before invoking application code. Until disposal finishes,
  // keep capacity reserved, preventing unbounded background teardown.
  private remove(id: string, entry: Entry<T>): Promise<void> {
    this.entries.delete(id);
    const drained = entry.leaseCount === 0
      ? Promise.resolve()
      : new Promise<void>(resolve => { entry.onDrained = resolve; });
    const task = drained.then(() => {
      entry.onDrained = undefined;
      return this.disposing.run(true, () => entry.dispose(entry.value));
    });
    this.closing.add(task);
    const release = () => { this.closing.delete(task); };
    void task.then(release, failure => {
      this.failedDisposals.push(failure);
      release();
    });
    return task;
  }

  /** Foreign and missing sessions are indistinguishable; an expired owner may dispose theirs. */
  async close(id: string, principal: string): Promise<boolean> {
    if (this.stopped) return false;
    const entry = this.entries.get(id);
    if (!entry || entry.principal !== principal) return false;
    await this.withDeadline(this.remove(id, entry));
    return true;
  }

  /** Explicitly reap all expired entries; call on request admission or a bounded timer. */
  async expire(): Promise<number> {
    if (this.stopped) return 0;
    const now = this.time();
    const tasks: Promise<void>[] = [];
    for (const [id, entry] of this.entries) {
      if (now >= entry.expiresAt) tasks.push(this.remove(id, entry));
    }
    await this.withDeadline(this.finish(tasks));
    return tasks.length;
  }

  /** Prevent admission immediately; drain outstanding disposals without duplicate close. */
  shutdown(): Promise<void> {
    // Awaiting shutdown from one of its own disposers would wait on itself forever.
    if (this.disposing.getStore()) return Promise.reject(new Error('Cannot shut down from a session disposer'));
    if (this.shutdownPromise) return this.shutdownPromise;
    this.stopped = true;
    const tasks = [...this.closing];
    for (const [id, entry] of this.entries) tasks.push(this.remove(id, entry));
    this.shutdownPromise = this.withDeadline(this.finish(tasks, [...this.failedDisposals]));
    return this.shutdownPromise;
  }

  // A timed-out caller gets an error, but pending cleanup remains tracked and
  // capacity stays reserved. Never force-close an in-flight lease or forget work.
  private withDeadline<TValue>(work: Promise<TValue>): Promise<TValue> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new SessionDrainTimeoutError()), this.drainTimeoutMs);
      void work.then(value => {
        clearTimeout(timer);
        resolve(value);
      }, failure => {
        clearTimeout(timer);
        reject(failure);
      });
    });
  }

  private async finish(tasks: Promise<void>[], priorFailures: unknown[] = []): Promise<void> {
    const results = await Promise.allSettled(tasks);
    const failures = [...priorFailures, ...results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])];
    if (failures.length > 0) throw new AggregateError(failures, 'Session disposal failed');
  }

  get size(): number {
    return this.entries.size + this.closing.size + this.failedDisposals.length;
  }
}
