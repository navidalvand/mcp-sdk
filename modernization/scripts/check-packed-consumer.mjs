// Pack/install a private WIP candidate in a clean fixture. Never publish or expose credentials.
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {spawnSync} from 'node:child_process';import assert from 'node:assert/strict';
const root=process.cwd(),npm=process.env.npm_execpath;
if(!npm)throw new Error('Run using npm run test:package');
const temp=await mkdtemp(join(tmpdir(),'petaproc-packed-'));
// Only standard transport/cache settings; never pass npm auth tokens or unrelated env to installs.
const names=['PATH','HOME','USERPROFILE','SystemRoot','TEMP','TMP','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','npm_config_cache','NPM_CONFIG_CACHE','npm_config_proxy','npm_config_http_proxy','npm_config_https_proxy','npm_config_noproxy','NPM_CONFIG_PROXY','NPM_CONFIG_HTTP_PROXY','NPM_CONFIG_HTTPS_PROXY','NPM_CONFIG_NOPROXY','npm_config_offline'];
const env=Object.fromEntries(names.filter(k=>process.env[k]!==undefined).map(k=>[k,process.env[k]]));
const isolatedHome=join(temp,'empty-home');await mkdir(isolatedHome);
env.HOME=isolatedHome; env.USERPROFILE=isolatedHome; env.npm_config_userconfig=join(isolatedHome,'.npmrc'); env.npm_config_globalconfig=join(isolatedHome,'global.npmrc');
function execute(args,cwd){const r=spawnSync(process.execPath,args,{cwd,env,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});if(r.status!==0)throw new Error(`Local command failed (${r.status}): ${r.stderr??''}`);return r.stdout;}
try{
 const raw=execute([npm,'pack','--ignore-scripts','--json','--pack-destination',temp],root);
 const pack=JSON.parse(raw)[0];const paths=new Set(pack.files.map(f=>f.path));
 const publicDocs=['README.md','LICENSE','ATTRIBUTION.md','STATUS.md','RELEASE-GATES.md','MIGRATION.md','QUALITY-GATES.md','COMPETITION.md','examples/README.md','examples/PROTECTED.md'];
 for(const name of ['package.json',...publicDocs,'dist/index.js','dist/index.d.ts'])assert.ok(paths.has(name),name);
 assert.ok([...paths].every(p=>p.startsWith('dist/')||['package.json',...publicDocs].includes(p)), 'Unexpected packed file');
 assert.ok([...paths].every(p=>!/(private-backup|snapshot-|\.env|\.git)/.test(p)), 'Private content in pack');
 assert.ok([...paths].every(p=>!p.includes('legacy-sessionful')), 'Experimental sessionful module must not ship in package');
 const consumer=join(temp,'consumer');await mkdir(consumer);await writeFile(join(consumer,'package.json'),JSON.stringify({name:'isolated-packed-consumer',version:'0.0.0',private:true,type:'module'}));
 execute([npm,'install','--ignore-scripts','--no-audit','--no-fund','--registry=https://registry.npmjs.org',join(temp,pack.filename),'@types/node@24.10.1'],consumer);
 const installed=JSON.parse(await readFile(join(consumer,'node_modules/@petaproc/mcp-sdk/package.json'),'utf8'));assert.equal(installed.private,true);assert.equal(installed.name,'@petaproc/mcp-sdk');
 await writeFile(join(consumer,'check.mjs'),`import assert from 'node:assert/strict';import * as sdk from '@petaproc/mcp-sdk';for(const name of ['McpTool','McpResource','McpPrompt','McpRegistry','createServer','serveLocalHttp','serveLocalStdio','SessionRegistry','createJwtVerifier','createObservability','createProtectedHandler','McpResourceTemplate','McpModule','mcpRegistryToken','createOAuthResourceMetadata','createLegacyCompatibilityHandler'])assert.equal(typeof sdk[name],'function',name);console.log('Packed ESM import PASS');`);
 const imported=execute([join(consumer,'check.mjs')],consumer);assert.match(imported,/PASS/);
 await writeFile(join(consumer,'checked.ts'),`import {McpTool, type HandlerContext} from '@petaproc/mcp-sdk';import {z} from 'zod';const schema=z.object({name:z.string()});class Provider{@McpTool({name:'hello',inputSchema:schema})hello(input:z.output<typeof schema>,ctx:HandlerContext){return input.name;}};void Provider;`);
 execute([resolve(root,'node_modules/typescript/bin/tsc'),'--strict','--noEmit','--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--experimentalDecorators','--skipLibCheck','--types','node','checked.ts'],consumer);
 console.log(JSON.stringify({scope:'Private pack/install/type consumer validation, no publication',files:paths.size,packedBytes:pack.size,version:installed.version,esmImport:'PASS',typescriptDecoratorConsumer:'PASS'},null,2));
}finally{await rm(temp,{recursive:true,force:true});}
