'use strict';
const {analyze}=require('./smap.cjs');
const {graph}=require('./graph.cjs');
const {markdown}=require('./insights.cjs');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),z=require('node:zlib');
const {execFileSync,spawnSync}=require('node:child_process');
const dir=path.join(__dirname,'.work/studio-demo');
function put(file,data){
  const p=path.join(dir,file);fs.mkdirSync(path.dirname(p),{recursive:true});
  fs.writeFileSync(p,typeof data==='string'?data:JSON.stringify(data));return p;
}
const flat=(sources,mappings,sourcesContent)=>({version:3,sources,mappings,sourcesContent,names:[]});
const save=(f,data)=>fs.writeFileSync(path.join(__dirname,f),JSON.stringify(data,null,2)+'\n');
function fixtures(){
  put('src/start.ts','import {render} from "widget";\nrender();');
  const first='node_modules/widget/dist.js',second='node_modules/panel/node_modules/widget/dist.js';
  put(first,'ABCD');put(first+'.map',flat(['core.js','lib/date.ts'],'AAAA,ECAA',['AB','export const date = 1;']));
  put('node_modules/widget/core.js','AB');
  put('node_modules/widget/core.js.map',flat(['lib/button.ts'],'AACA',['// omitted\nexport const button = "<\/script><img src=x>";\n// unused']));
  put('dist/app.js','goABCD!!');put('dist/app.js.map',flat(['../src/start.ts','../'+first,'../'+second],'AAAA,ECAA,EAAE,ECAF',['import {render} from "widget";\nrender();','ABCD','!!']));
  put('dist/lazy.js','AB');put('dist/lazy.js.map',flat(['../'+first],'AAAA',['ABCD']));
  put('dist/main.css','a{color:red}\n/*# sourceMappingURL=main.css.map */');
  put('dist/main.css.map',flat(['../src/style.scss'],'AAAA',['a { color: red; }']));
  put('old/app.js','go');put('old/app.js.map',flat(['../src/start.ts'],'AAAA'));
  const lock=put('package-lock.json',{packages:{'node_modules/widget':{version:'2.0.0'},'node_modules/panel/node_modules/widget':{version:'1.2.3'}}});
  const graph=put('graph.json',{inputs:{'src/start.ts':{imports:[{path:first},{path:second}]},[first]:{imports:[]},[second]:{imports:[]}},outputs:{'dist/app.js':{entryPoint:'src/start.ts'}}});
  return {root:dir,'before-root':dir,before:path.join(dir,'old'),graph,lock,deep:true,sources:true,brotli:true,gzip:true,zstd:true,'max-growth':0};
}
async function main(){
  const opts=fixtures(),input=path.join(dir,'dist');
  const html=path.join(__dirname,'demo.html'),md=path.join(__dirname,'demo.md');
  const results=[];
  for(const portable of [false,true]){
    const data=await analyze(input,{...opts,portable,html:portable?null:html,markdown:portable?null:md,label:'Widget · 2.0','before-label':'1.0'});
    const a=data.bundles[0],leaf=a.items.find(v=>v.path.endsWith('button.ts'));
    assert.equal(data.depth.levels,2);assert.equal(data.depth.resolved,3);
    assert.equal(leaf.raw,2);
    assert.deepEqual(leaf.previews[0].ranges,[[2,2]]);
    assert.deepEqual(leaf.chain,['src/start.ts','node_modules/widget/dist.js']);
    assert.equal(data.graph.matched,5);
    assert.equal(data.types.js,10);assert.equal(data.types.css,fs.statSync(path.join(input,'main.css')).size);
    assert.equal(data.mapped,22);assert.equal(data.total,data.types.js+data.types.css);
    assert.equal(data.diff.total,data.total-2);
    assert.equal(data.repeated.length,1);assert.equal(data.repeated[0].raw,4);
    assert.equal(data.packages.length,1);assert.equal(data.packages[0].copies.length,2);
    assert.deepEqual(data.packages[0].versions,['2.0.0','1.2.3']);
    assert.equal(data.diff.packages[0].delta,8);assert.equal(data.budget.passed,false);
    assert.equal(a.brotli,z.brotliCompressSync('goABCD!!',{params:{[z.constants.BROTLI_PARAM_QUALITY]:4}}).length);
    assert.equal(leaf.zstd,z.zstdCompressSync('AB',{params:{[z.constants.ZSTD_c_compressionLevel]:3}}).length);
    assert.equal(data.diff.brotli,data.brotli-z.brotliCompressSync('go',{params:{[z.constants.BROTLI_PARAM_QUALITY]:4}}).length);
    assert.ok(!JSON.stringify(await analyze(input,{root:dir,deep:true})).includes('export const button'));
    assert.equal((await analyze(input,{...opts,portable,'source-limit':0})).previews.omitted,6);
    assert.ok(!markdown({...data,label:'@here <img>|[x](bad)'}).includes('@here'));
    results.push({engine:data.engine,mapped:data.mapped,deep:data.depth,graph:data.graph,packages:data.packages,preview:data.previews});
  }
  assert.ok(!fs.readFileSync(html,'utf8').includes('</script><img'));
  const cli=path.join(__dirname,'smap.cjs');
  for(const [limit,status] of [[0,2],[999,0]]){
    const p=spawnSync(process.execPath,[cli,input,'--before',opts.before,'--max-growth',String(limit),'--markdown',path.join(dir,'pr.md')],{encoding:'utf8'});
    assert.equal(p.status,status,p.stderr);
  }
  await assert.rejects(analyze(input,{...opts,markdown:opts.graph}),/冲突/);
  const cycle=put('bad/a.js','A');
  put('bad/a.js.map',flat(['a.js'],'AAAA',['A']));
  await assert.rejects(analyze(cycle,{deep:true}),/成环/);
  const stale=put('bad/f.js','x');
  put('bad/f.js.map',flat(['a.js'],'AAAA',['B']));
  assert.equal((await analyze(stale,{deep:true})).depth.stale,1);
  const pnpm=put('bad/p.js','xyz');
  put('bad/p.js.map',flat(['../node_modules/.pnpm/@lib+foo@3.2.1/node_modules/@lib/foo/index.js'],'AAAA'));
  assert.equal((await analyze(pnpm)).packages[0].versions[0],'3.2.1');
  const ambiguous=graph({inputs:{a:{imports:[{path:'one/src/x'},{path:'two/src/x'}]},'one/src/x':{},'two/src/x':{}},outputs:{o:{entryPoint:'a'}}});
  const row={path:'../src/x'};ambiguous.link(row);
  assert.equal(row.chain,undefined);assert.equal(ambiguous.summary.ambiguous,1);
  save('features.json',{results,checked:['CSS','nested maps','embedded source opt-in','line anchors','brotli','zstd','package roots','npm lock','pnpm','repeated source','import paths','ambiguous imports','markdown escaping','CI exit 0/2','cycles','stale maps','output guard']});
  console.log('Feature checks passed',results.map(r=>r.engine));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
