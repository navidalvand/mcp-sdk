// Public OAuth Protected Resource Metadata only (RFC 9728 / MCP v2).
import {
    OAuthError, OAuthErrorCode, bearerAuthChallengeResponse,
    buildOAuthProtectedResourceMetadata, getOAuthProtectedResourceMetadataUrl,
    oauthMetadataResponse, type AuthMetadataOptions,
} from '@modelcontextprotocol/server';

export type OAuthResourceMetadataOptions = Readonly<{
    resource: string;
    // Explicitly pinned, trusted AS configuration. No client-directed discovery.
    authorizationServer: Readonly<{
        issuer: string;
        authorizationEndpoint: string;
        tokenEndpoint: string;
        responseTypesSupported: readonly string[];
    }>;
    // Only public scopes supported by this resource, not per-tenant policy.
    scopesSupported: readonly string[];
    resourceName?: string;
    documentationUrl?: string;
}>;

const scopeToken = /^[\x21\x23-\x5b\x5d-\x7e]{1,256}$/;
function httpsUrl(value: string): URL {
    try {
        if (typeof value !== 'string' || value.length > 2048) throw new Error();
        const u=new URL(value);
        // Stricter than base RFC: only canonical HTTPS URLs, no query,
        // fragment, userinfo, or encoded separators (ambiguous routing).
        if (u.protocol!=='https:' || u.href!==value || u.username || u.password ||
            u.search || u.hash || /[?#]/.test(value) || /%2f|%5c/i.test(u.pathname))
            throw new Error();
        return u;
    } catch { throw new TypeError('Expected canonical HTTPS URL'); }
}
function scopes(values: readonly string[]): string[] {
    if (!Array.isArray(values) || values.length>256 ||
        !values.every(v=>typeof v==='string' && scopeToken.test(v)) ||
        new Set(values).size!==values.length) throw new TypeError('Invalid public scope configuration');
    return [...values];
}
export type BearerChallengeReason = 'missing' | 'invalid_token' | 'insufficient_scope';

/**
 * Public, static resource discovery. Only the exact origin/path produced by
 * the official SDK helper is handled. The SDK's legacy resource-origin
 * authorization-server metadata proxy is intentionally disabled: clients
 * follow the explicitly configured issuer instead. No network calls.
 */
export function createOAuthResourceMetadata(options: OAuthResourceMetadataOptions) {
    const resourceServerUrl=httpsUrl(options.resource);
    const issuer=httpsUrl(options.authorizationServer.issuer);
    const authorizationEndpoint=httpsUrl(options.authorizationServer.authorizationEndpoint);
    const tokenEndpoint=httpsUrl(options.authorizationServer.tokenEndpoint);
    // This profile deliberately restricts the single trusted AS's endpoints
    // to the issuer's origin; deployments requiring split-origin endpoints
    // must use a separately reviewed explicit allowlist.
    if (authorizationEndpoint.origin!==issuer.origin || tokenEndpoint.origin!==issuer.origin)
        throw new TypeError('AS endpoints must match the pinned issuer origin');
    const responseTypes=options.authorizationServer.responseTypesSupported;
    if (!Array.isArray(responseTypes) || responseTypes.length!==1 || responseTypes[0]!=='code')
        throw new TypeError('This profile requires authorization code response type');
    const scopesSupported=scopes(options.scopesSupported);
    if (options.resourceName!==undefined && (typeof options.resourceName!=='string' ||
        options.resourceName.trim()!==options.resourceName || options.resourceName.length===0 ||
        options.resourceName.length>128 || /[\x00-\x1f\x7f]/.test(options.resourceName)))
        throw new TypeError('Invalid public resource name');
    const serviceDocumentationUrl=options.documentationUrl===undefined
        ? undefined : httpsUrl(options.documentationUrl);
    const config:AuthMetadataOptions={
        resourceServerUrl, oauthMetadata:{
            issuer:issuer.href, authorization_endpoint:authorizationEndpoint.href,
            token_endpoint:tokenEndpoint.href,response_types_supported:[...responseTypes],
        }, scopesSupported, resourceName:options.resourceName, serviceDocumentationUrl,
    };
    // Validate immediately using exactly the SDK's builder.
    buildOAuthProtectedResourceMetadata(config);
    const metadataUrl=getOAuthProtectedResourceMetadataUrl(resourceServerUrl);
    const allowedScopes=new Set(scopesSupported);
    return Object.freeze({
        resource:resourceServerUrl.href,
        issuer:issuer.href,
        metadataUrl,
        handle(request:Request):Response|undefined {
            // Reject aliases, query strings, and foreign origins, including
            // trailing slash variants that the SDK helper otherwise accepts.
            if (request.url!==metadataUrl) return undefined;
            return oauthMetadataResponse(request,config);
        },
        challenge(reason:BearerChallengeReason, publicRequiredScopes:readonly string[]=[]):Response {
            const requiredScopes=scopes(publicRequiredScopes);
            if (!requiredScopes.every(s=>allowedScopes.has(s)))
                throw new TypeError('Challenge scope is not declared public');
            if (reason==='missing') {
                // RFC 6750: a request with no authentication information should
                // receive a Bearer challenge without an OAuth error attribute.
                return new Response(null,{status:401,headers:{
                    'WWW-Authenticate':`Bearer resource_metadata="${metadataUrl}"`,
                    'Cache-Control':'no-store',
                }});
            }
            if (reason!=='invalid_token' && reason!=='insufficient_scope')
                throw new TypeError('Invalid challenge reason');
            if (reason==='insufficient_scope' && requiredScopes.length===0)
                throw new TypeError('Insufficient scope challenge requires a public scope');
            // No provider exception, tenant identifier, token or internal
            // permission is reflected into the public error or header.
            const response=bearerAuthChallengeResponse(
                new OAuthError(
                    reason==='invalid_token'?OAuthErrorCode.InvalidToken:OAuthErrorCode.InsufficientScope,
                    reason==='invalid_token'?'Authentication required':'Insufficient scope',
                ),{resourceMetadataUrl:metadataUrl,requiredScopes},
            );
            response.headers.set('Cache-Control','no-store');
            return response;
        },
    });
}
