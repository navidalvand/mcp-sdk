// New v2 authorization prerequisite. No identity provider or JWT verifier implemented here.
import { verifyBearerToken, type OAuthTokenVerifier } from '@modelcontextprotocol/server';

export type VerifiedPrincipal = Readonly<{
    issuer: string;
    subject: string;
    clientId: string;
    audience: string;
    scopes: readonly string[];
    expiresAt: number;
    key: string;
}>;

export class AuthorizationError extends Error {
    constructor(readonly code: 'invalid_token' | 'forbidden') {
        super(code === 'invalid_token' ? 'Authentication required' : 'Access denied');
        this.name = 'AuthorizationError';
    }
}

export type AuthorizationOptions = Readonly<{
    // Trusted verifier MUST validate signature/introspection, revocation, token issuer,
    // subject and audience; return verified issuer and subject in AuthInfo.extra.
    // Never derive these values from caller headers or unverified token payloads.
    verifier: OAuthTokenVerifier;
    issuer: string;
    audience: string;
    // Explicit operation keys (e.g. tool:echo); an empty scope array means
    // authenticated-only. Unknown keys always deny.
    operations: Readonly<Record<string, readonly string[]>>;
}>;

const identifier = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 2048 &&
    value.trim() === value && !/[\x00-\x1f\x7f]/.test(value);
const scope = (value: unknown): value is string =>
    typeof value === 'string' && /^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/.test(value);
const isCanonicalHttpsUrl = (value: string): boolean => {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && url.username === '' && url.password === '' &&
            url.hash === '' && url.href === value;
    } catch { return false; }
};

// Each instance brands its own immutable principals; a structurally identical
// object is not authentication evidence. Call authenticate for every request.
export class AuthorizationPolicy {
    readonly #issued = new WeakSet<VerifiedPrincipal>();
    readonly #operations: ReadonlyMap<string, readonly string[]>;
    readonly #issuer: string;
    readonly #audience: string;
    readonly #verify: OAuthTokenVerifier['verifyAccessToken'];

    constructor(options: AuthorizationOptions) {
        if (!isCanonicalHttpsUrl(options.issuer) || !isCanonicalHttpsUrl(options.audience))
            throw new TypeError('Expected canonical HTTPS issuer and resource identifiers');
        if (typeof options.verifier?.verifyAccessToken !== 'function')
            throw new TypeError('Explicit trusted token verifier required');
        this.#issuer = options.issuer;
        this.#audience = options.audience;
        this.#verify = options.verifier.verifyAccessToken.bind(options.verifier);
        const rules = new Map<string, readonly string[]>();
        for (const [name, scopes] of Object.entries(options.operations)) {
            if (!identifier(name) || !Array.isArray(scopes) || scopes.length > 256 || !scopes.every(scope))
                throw new TypeError('Invalid authorization rule');
            rules.set(name, Object.freeze([...new Set(scopes)]));
        }
        this.#operations = rules;
    }

    get issuer(): string {return this.#issuer;}
    get audience(): string {return this.#audience;}

    async authenticate(header: string | null | undefined): Promise<VerifiedPrincipal> {
        try {
            // SDK splits on space and may ignore trailing words; reject ambiguous
            // headers before delegation. Limit input without decoding a JWT.
            if (typeof header !== 'string' || header.length > 8192 ||
                !/^Bearer [A-Za-z0-9._~+\/-]+=*$/i.test(header)) throw new Error();
            const info = await verifyBearerToken(header, {
                verifier: { verifyAccessToken: this.#verify },
                expectedResource: new URL(this.#audience),
            });
            const issuer = info.extra?.issuer;
            const subject = info.extra?.subject;
            if (issuer !== this.#issuer || !identifier(subject) || !identifier(info.clientId) ||
                !(info.resource instanceof URL) || info.resource.href !== this.#audience ||
                !Number.isSafeInteger(info.expiresAt) || info.expiresAt! <= Date.now() / 1000 ||
                !Array.isArray(info.scopes) || info.scopes.length > 256 || !info.scopes.every(scope))
                throw new Error();
            // The token itself is deliberately omitted. Include client, issuer,
            // subject and exact audience in the ownership key; JSON encoding is
            // collision-safe even when claims contain separators.
            const principal: VerifiedPrincipal = Object.freeze({
                issuer, subject, clientId: info.clientId, audience: this.#audience,
                scopes: Object.freeze([...new Set(info.scopes)]), expiresAt: info.expiresAt!,
                key: JSON.stringify([issuer, subject, info.clientId, this.#audience]),
            });
            this.#issued.add(principal);
            return principal;
        } catch {
            // Provider details, token values and exception text must never escape.
            throw new AuthorizationError('invalid_token');
        }
    }

    authorize(principal: VerifiedPrincipal, operation: string, ownerKey?: string): void {
        if (!this.#issued.has(principal) || principal.expiresAt <= Date.now() / 1000)
            throw new AuthorizationError('invalid_token');
        const required = this.#operations.get(operation);
        if (!required || !required.every(s => principal.scopes.includes(s)) ||
            (ownerKey !== undefined && ownerKey !== principal.key))
            throw new AuthorizationError('forbidden');
    }
}
