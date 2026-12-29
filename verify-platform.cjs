'use strict';
// Exercise the distributed binary itself, including the stdin protocol. Fail on a fallback.
const {analyze}=require('./smap.cjs');
const {select}=require('./platform.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os'),z=require('node:zlib');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'smap-matrix-'));
async function test(){
  const native=select({'require-native':true});
  assert.ok(native);
  const text='const s="中文😀";\n'+'let z=3;'.repeat(20000);
  function asset(name,code,sources,mappings){
    fs.writeFileSync(path.join(dir,name),code);
    fs.writeFileSync(path.join(dir,name+'.map'),JSON.stringify({version:3,file:name,names:[],sources,mappings,sourcesContent:sources.map(()=>code)}));
  }
  asset('应用.js',text,['src/a.ts','src/b.ts'],'AAAA;ACCA');
  asset('style.css','h1{color:red}', ['src/style.scss'],'AAAA');
  const args={gzip:true,zstd:true,brotli:true,deep:true,sources:true,strict:true,'require-maps':true};
  const cold=await analyze(dir,{...args,'require-native':true});
  const cache=path.join(dir,'z.json'),stats={};
  for(const jobs of [1,2,4,8]){
    const r=await analyze(dir,{...args,jobs,cache,cacheStats:stats,'require-native':true});
    assert.deepEqual(r,cold);
  }
  assert.ok(stats.hit>0&&!stats.computed);
  assert.equal(cold.engine,'blood');
  assert.equal(cold.bundles.length,2);
  const js=cold.bundles.find(b=>b.name.endsWith('.js'));
  assert.equal(js.mapped,Buffer.byteLength(text)-1);
  assert.equal(js.zstd,z.zstdCompressSync(text,{params:{[z.constants.ZSTD_c_compressionLevel]:3}}).length);
  assert.equal(js.gzip,z.gzipSync(text,{level:6}).length);
  assert.equal(js.brotli,z.brotliCompressSync(text,{params:{[z.constants.BROTLI_PARAM_QUALITY]:4}}).length);
  const portable=await analyze(dir,{...args,portable:true});
  assert.deepEqual({...portable,engine:'blood'},cold);
  fs.appendFileSync(path.join(dir,'应用.js'),'x');
  const next=await analyze(dir,{...args,cache,cacheStats:stats});
  assert.equal(next.total,cold.total+1);assert.ok(stats.computed>0&&stats.hit>0);
  await assert.rejects(analyze(dir,{...args,cache:cache,json:cache}),/冲突/);
  await assert.rejects(analyze(dir,{...args,cache:path.join(dir,'style.css.map')}),/占用/);
  await assert.rejects(analyze(dir,{...args,portable:true,'require-native':true}),/冲突/);
  console.log(JSON.stringify({host:process.platform,cpu:process.arch,node:process.version,engine:cold.engine,executable:path.basename(native),bytes:cold.total,matched:true,invalidation:stats}));
}
test().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{
  for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));
  fs.rmdirSync(dir);
});
