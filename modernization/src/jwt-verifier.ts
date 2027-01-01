// Explicit JWT access-token profile for the MCP OAuth resource server.
// No remote key discovery: caller supplies trusted, issuer-bound public JWKS.
import { createLocalJWKSet, jwtVerify, type JWK, type JSONWebKeySet } from 'jose';
import { OAuthError, OAuthErrorCode, type AuthInfo, type OAuthTokenVerifier } from '@modelcontextprotocol/server';

export type JwtVerifierOptions = Readonly<{
    issuer: string;
    audience: string;
    clientIds: readonly string[];
    algorithm: 'RS256' | 'ES256';
    jwks: JSONWebKeySet;
    // Maximum accepted token lifetime, in seconds; default 15 minutes.
    maxTokenLifetimeSeconds?: number;
}>;

const identifier = (v: unknown): v is string =>
    typeof v === 'string' && v.length > 0 && v.length <= 2048 &&
    v.trim() === v && !/[\x00-\x1f\x7f]/.test(v);
const scopeToken = /^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/;
const encoded = (v: unknown): v is string =>
    typeof v === 'string' && v.length > 0 && /^[A-Za-z0-9_-]+$/.test(v);
const canonicalHttps = (input: string): boolean => {
    try {
        const u = new URL(input);
        return u.protocol === 'https:' && u.href === input && !u.hash &&
            !u.username && !u.password;
    } catch { return false; }
};

function publicKey(jwk: JWK, algorithm: JwtVerifierOptions['algorithm']): JWK {
    if (!identifier(jwk.kid) || (jwk.alg !== undefined && jwk.alg !== algorithm) ||
        (jwk.use !== undefined && jwk.use !== 'sig') ||
        (jwk.key_ops !== undefined && (!Array.isArray(jwk.key_ops) ||
            jwk.key_ops.length !== 1 || jwk.key_ops[0] !== 'verify')) ||
        // Reject accidental private/secret key configuration rather than accepting
        // and copying it into the verifier's in-memory snapshot.
        ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k'].some(k => k in jwk))
        throw new TypeError('Expected public verification key');
    const base = {kid:jwk.kid, alg:algorithm, use:'sig', key_ops:['verify']};
    if (algorithm === 'RS256' && jwk.kty === 'RSA' && encoded(jwk.n) && encoded(jwk.e))
        return {...base, kty:'RSA', n:jwk.n, e:jwk.e};
    if (algorithm === 'ES256' && jwk.kty === 'EC' &&
        jwk.crv === 'P-256' && encoded(jwk.x) && encoded(jwk.y))
        return {...base, kty:'EC', crv:'P-256', x:jwk.x, y:jwk.y};
    throw new TypeError('Key type incompatible with configured algorithm');
}

/**
 * Local pinned-JWKS verifier for a strict JWT access-token profile:
 * typ=at+jwt, exact issuer and single intended audience, explicitly allowed
 * client_id, nonempty subject, exp/iat/nbf integer NumericDates, and RFC 6749
 * space-delimited scope (the empty string grants no scopes). Tokens without
 * this profile are intentionally rejected. No implicit clock skew.
 *
 * The application must provision keys out of band from its trusted issuer
 * and atomically replace this verifier/policy during key rotation. This
 * library does not fetch caller-supplied URLs, manage issuer trust, perform
 * introspection/revocation/replay detection, or terminate TLS.
 */
export function createJwtVerifier(options: JwtVerifierOptions): OAuthTokenVerifier {
    if (!canonicalHttps(options.issuer) || !canonicalHttps(options.audience) ||
        !['RS256','ES256'].includes(options.algorithm) ||
        !Array.isArray(options.clientIds) || options.clientIds.length === 0 ||
        options.clientIds.length > 256 || !options.clientIds.every(identifier) ||
        !Array.isArray(options.jwks?.keys) || options.jwks.keys.length === 0 ||
        options.jwks.keys.length > 32)
        throw new TypeError('Invalid JWT verifier configuration');
    const lifetime = options.maxTokenLifetimeSeconds ?? 900;
    if (!Number.isSafeInteger(lifetime) || lifetime < 1 || lifetime > 86400)
        throw new TypeError('Invalid JWT lifetime limit');
    const issuer=options.issuer, audience=options.audience, algorithm=options.algorithm;
    const clients = new Set(options.clientIds);
    const keys = options.jwks.keys.map(k => publicKey(k,algorithm));
    const keyIds = new Set(keys.map(k=>k.kid));
    if (keyIds.size !== keys.length) throw new TypeError('Duplicate verification key ID');
    const getKey = createLocalJWKSet({keys});

    return Object.freeze({
        async verifyAccessToken(token: string): Promise<AuthInfo> {
            try {
                if (typeof token !== 'string' || token.length > 8185 ||
                    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
                    throw new Error();
                const { payload } = await jwtVerify(token, (header,jws)=>{
                    // Header is not authenticated yet; it may select only an
                    // already pinned public key, not supply key material/location.
                    if (header.alg !== algorithm || header.typ !== 'at+jwt' ||
                        !identifier(header.kid) || !keyIds.has(header.kid) ||
                        ['jku','jwk','x5u','x5c'].some(k=>k in header)) throw new Error();
                    return getKey(header,jws);
                }, {
                    issuer, audience, algorithms:[algorithm], typ:'at+jwt',
                    requiredClaims:['iss','aud','sub','client_id','exp','iat','nbf','scope'],
                    maxTokenAge:lifetime, clockTolerance:0,
                });
                const {iss, aud, sub, exp, iat, nbf, client_id, scope} = payload;
                const now = Date.now()/1000;
                if (iss !== issuer ||
                    !(aud === audience || (Array.isArray(aud) && aud.length===1 && aud[0]===audience)) ||
                    !identifier(sub) || !identifier(client_id) || !clients.has(client_id) ||
                    typeof exp !== 'number' || typeof iat !== 'number' || typeof nbf !== 'number' ||
                    ![exp,iat,nbf].every(Number.isSafeInteger) || iat < 0 || nbf < 0 ||
                    exp <= now || nbf > now || iat > now || nbf >= exp || iat >= exp ||
                    exp-iat > lifetime || now-iat > lifetime ||
                    typeof scope !== 'string' || scope.length > 4096)
                    throw new Error();
                const scopes=scope===''?[]:scope.split(' ');
                if (scopes.length>256 || !scopes.every(s=>scopeToken.test(s))) throw new Error();
                return {
                    // AuthInfo requires token; consumers should discard it once
                    // their immutable principal is derived (AuthorizationPolicy does).
                    token, clientId:client_id, scopes:[...new Set(scopes)],
                    expiresAt:exp, resource:new URL(audience), extra:{issuer,subject:sub},
                };
            } catch {
                // All JOSE/provider error details are redacted; no token echo.
                throw new OAuthError(OAuthErrorCode.InvalidToken, 'Authentication required');
            }
        },
    });
}
