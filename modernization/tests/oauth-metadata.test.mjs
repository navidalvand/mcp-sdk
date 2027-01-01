import {test} from 'node:test';
import assert from 'node:assert/strict';
import {getOAuthProtectedResourceMetadataUrl} from '@modelcontextprotocol/server';
import {createOAuthResourceMetadata} from '../dist/oauth-metadata.js';

const resource='https://resource.example/mcp';
const issuer='https://issuer.example/';
const metadataUrl='https://resource.example/.well-known/oauth-protected-resource/mcp';
const config={
    resource,
    authorizationServer:{issuer,authorizationEndpoint:'https://issuer.example/authorize',
        tokenEndpoint:'https://issuer.example/token',responseTypesSupported:['code']},
    scopesSupported:['read','write'],resourceName:'Example MCP',documentationUrl:'https://resource.example/docs',
};
test('exact path-aware SDK metadata, immutable configuration and public fields only',async()=>{
    const options=structuredClone(config);
    options.privateSecret='INTERNAL_TOKEN';
    const m=createOAuthResourceMetadata(options);
    options.scopesSupported.push('private');options.authorizationServer.issuer='https://rogue.example/';
    assert.equal(m.metadataUrl,metadataUrl);
    assert.equal(m.metadataUrl,getOAuthProtectedResourceMetadataUrl(new URL(resource)));
    const response=m.handle(new Request(metadataUrl,{headers:{Authorization:'Bearer PRIVATE'}}));
    assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/json');
    assert.deepEqual(await response.json(),{
        resource,authorization_servers:[issuer],scopes_supported:['read','write'],
        resource_name:'Example MCP',resource_documentation:'https://resource.example/docs',
    });
    const root=createOAuthResourceMetadata({...config,resource:'https://resource.example/'});
    assert.equal(root.metadataUrl,'https://resource.example/.well-known/oauth-protected-resource');
    assert.equal((await root.handle(new Request(root.metadataUrl)).json()).resource,'https://resource.example/');
});
test('strict route, no AS metadata proxy, alias or query; SDK HEAD/OPTIONS/405 semantics',async()=>{
    const m=createOAuthResourceMetadata(config);
    for(const url of [
        metadataUrl+'/',metadataUrl+'?tenant=private',metadataUrl.replace('resource.example','evil.example'),
        'http://resource.example/.well-known/oauth-protected-resource/mcp',
        'https://resource.example/.well-known/oauth-protected-resource',
        'https://resource.example/.well-known/oauth-authorization-server',
    ]) assert.equal(m.handle(new Request(url)),undefined,url);
    const head=m.handle(new Request(metadataUrl,{method:'HEAD'}));
    assert.equal(head.status,200);assert.equal(await head.text(),'');
    const options=m.handle(new Request(metadataUrl,{method:'OPTIONS'}));
    assert.equal(options.status,204);assert.equal(await options.text(),'');
    const post=m.handle(new Request(metadataUrl,{method:'POST'}));
    assert.equal(post.status,405);assert.equal(post.headers.get('allow'),'GET, HEAD, OPTIONS');
});
test('401 missing and invalid bearer challenges and 403 public insufficient_scope',async()=>{
    const m=createOAuthResourceMetadata(config);
    const missing=m.challenge('missing');
    assert.equal(missing.status,401);assert.equal(missing.headers.get('www-authenticate'),`Bearer resource_metadata="${metadataUrl}"`);
    assert.equal(await missing.text(),'');assert.equal(missing.headers.get('cache-control'),'no-store');
    const invalid=m.challenge('invalid_token');
    assert.equal(invalid.status,401);
    assert.match(invalid.headers.get('www-authenticate'),/^Bearer /);
    assert.ok(invalid.headers.get('www-authenticate').includes('error="invalid_token"'));
    assert.ok(invalid.headers.get('www-authenticate').includes(`resource_metadata="${metadataUrl}"`));
    assert.deepEqual(await invalid.json(),{error:'invalid_token',error_description:'Authentication required'});
    const denied=m.challenge('insufficient_scope',['write']);
    assert.equal(denied.status,403);
    assert.ok(denied.headers.get('www-authenticate').includes('error="insufficient_scope"'));
    assert.ok(denied.headers.get('www-authenticate').includes('scope="write"'));
    assert.ok(denied.headers.get('www-authenticate').includes(`resource_metadata="${metadataUrl}"`));
    assert.throws(()=>m.challenge('insufficient_scope',['internal:tenant-secret']),TypeError);
    assert.throws(()=>m.challenge('insufficient_scope'),TypeError);
    assert.throws(()=>m.challenge('unexpected'),TypeError);
});
test('invalid resource, issuer, AS endpoints and public scopes fail at construction',()=>{
    for(const override of [
        {resource:'http://resource.example/mcp'},{resource:resource+'?x=1'},
        {resource:resource+'#fragment'},{resource:'https://user:pass@resource.example/mcp'},
        {resource:'https://resource.example/a%2Fb'},{resource:'https://RESOURCE.example/mcp'},
        {authorizationServer:{...config.authorizationServer,issuer:'http://issuer.example/'}},
        {authorizationServer:{...config.authorizationServer,issuer:issuer+'?query'}},
        {authorizationServer:{...config.authorizationServer,tokenEndpoint:'https://rogue.example/token'}},
        {authorizationServer:{...config.authorizationServer,responseTypesSupported:['token']}},
        {scopesSupported:['read','read']},{scopesSupported:['read write']},
        {scopesSupported:['a"b']},{scopesSupported:['a\\b']},
        {resourceName:'public\nprivate'},{documentationUrl:'http://resource.example/docs'},
    ]) assert.throws(()=>createOAuthResourceMetadata({...config,...override}),TypeError,JSON.stringify(override));
});
