'use strict';
const {readFileSync,readdirSync}=require('node:fs');
const {createHash}=require('node:crypto');const assert=require('node:assert/strict');const path=require('node:path');const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');const archive=readFileSync(path.join(root,'archive/mcp-sdk-1.0.0.tgz'));
assert.equal(createHash('sha1').update(archive).digest('hex'),'03fbb7493daf5ad73d563eabcb031dfc4ce1b8fc');assert.equal(createHash('sha512').update(archive).digest('base64'),'F3UvV6eY9TSW40263XP7k4yslYwfRu94532uBjgSEN82H0bHIYHmiIFDc/v8PfRb30pB1c0JqKkso6afV2FxHg==');
const info=JSON.parse(readFileSync(path.join(root,'evidence/recovery-manifest.json'),'utf8'));assert.equal(info.files.length,36);for(const file of info.files){const b=readFileSync(path.join(root,'recovered-original',file.path));assert.equal(b.length,file.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),file.sha256)}
function execute(command,args,env={}){const r=spawnSync(command,args,{cwd:root,env:{PATH:process.env.PATH,HOME:process.env.HOME,...env},stdio:'inherit'});if(r.status!==0)throw new Error(`${command} failed: ${r.status}`)}
execute(process.execPath,[path.join(root,'node_modules/typescript/bin/tsc'),'-p','reconstruction/tsconfig.json']);
const decls=info.files.filter(f=>f.path.endsWith('.d.ts'));assert.equal(decls.length,11);for(const f of decls)assert.deepEqual(readFileSync(path.join(root,'reconstruction',f.path)),readFileSync(path.join(root,'recovered-original',f.path)));
for(const variant of ['recovered-original','reconstruction'])execute(process.execPath,['--test','reconstruction/tests/legacy-parity.cjs'],{MCP_TEST_ENTRY:path.join(root,variant,'dist/index.js')});
console.log('Archive, 36 file hashes, 11 declaration comparisons, strict build, and scoped legacy parity passed. Not a release certificate.');
