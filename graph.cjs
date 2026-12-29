'use strict';
const path=require('node:path');
const {slash,invariant}=require('./maps.cjs');
const clean=s=>path.posix.normalize(slash(s).replace(/^webpack:\/\/[^/]*\//,'').replace(/^\0/,''));
function graph(doc){
  let format;
  const edges=new Map(),roots=new Set(),names=new Map(),add=(from,to)=>{
    if(from&&to&&from!==to)edges.get(from)?.add(to);
  };
  function node(id,label=id){if(!edges.has(id))edges.set(id,new Set());names.set(id,clean(label));}
  if(doc.inputs&&doc.outputs){
    format='esbuild';
    for(const k of Object.keys(doc.inputs))node(k);
    for(const [k,v] of Object.entries(doc.inputs))for(const imp of v.imports||[])if(!imp.external)add(k,imp.path);
    const outputs=Object.values(doc.outputs).filter(o=>o.entryPoint);
    const dynamic=new Set(Object.values(doc.inputs).flatMap(i=>i.imports||[]).filter(i=>i.kind==='dynamic-import').map(i=>i.path));
    for(const o of outputs)if(!dynamic.has(o.entryPoint))roots.add(o.entryPoint);
    if(!roots.size)for(const o of outputs)roots.add(o.entryPoint);
  }else if(Array.isArray(doc.modules)&&doc.format==='rollup'){
    format='rollup';
    for(const m of doc.modules){node(m.id);if(m.isEntry)roots.add(m.id);}
    for(const m of doc.modules)for(const to of m.imports)add(m.id,to);
  }else if(Array.isArray(doc.modules)){
    format='webpack';
    const mods=[];
    function gather(items){for(const m of items){if(m.identifier)mods.push(m);if(m.modules)gather(m.modules);if(m.children)gather(m.children);}}
    gather(doc.modules);
    const alias=new Map();
    for(const m of mods){
      node(m.identifier,m.nameForCondition||m.name||m.identifier);
      if(m.id!=null)alias.set(m.id,m.identifier);
    }
    for(const m of mods){
      for(const r of m.reasons||[]){
        if(r.active===false)continue;
        const from=r.moduleIdentifier||alias.get(r.moduleId);
        if(from)add(from,m.identifier);
        else if(r.type==='entry'||r.type==='include')roots.add(m.identifier);
      }
      if(m.issuer)add(m.issuer,m.identifier);
      if(m.issuerPath?.length)roots.add(m.issuerPath[0].identifier);
    }
  }else throw Error('需要 esbuild metafile、Rollup 图或含 reasons 的 Webpack stats');
  const queue=[...roots].filter(id=>edges.has(id)),parent=new Map(queue.map(k=>[k,null]));
  invariant(queue.length,'依赖图缺少入口，请导出 entryPoint 或 reasons');
  for(let i=0;i<queue.length;i++){
    const id=queue[i];
    for(const to of edges.get(id))if(edges.has(to)&&!parent.has(to)){parent.set(to,id);queue.push(to);}
  }
  // Match exact module names first. A suffix is usable only if it is unique on both sides.
  const exact=new Map(),suffix=new Map();
  function put(m,s,id){m.set(s,m.has(s)&&m.get(s)!==id?null:id);}
  function parts(s){return clean(s).split('/').filter(p=>p&&p!=='.'&&p!=='..');}
  for(const id of queue){
    const name=names.get(id);
    put(exact,name,id);
    const a=parts(name);
    for(let i=Math.max(0,a.length-24);i<=a.length-2;i++)put(suffix,a.slice(i).join('/'),id);
  }
  const summary={format,entries:[...roots].filter(k=>names.has(k)).map(k=>names.get(k)),reachable:queue.length,matched:0,ambiguous:0,unmatched:0};
  function locate(s){
    if(exact.has(clean(s)))return exact.get(clean(s));
    const a=parts(s);
    for(let i=Math.max(0,a.length-24);i<=a.length-2;i++){
      const k=a.slice(i).join('/');
      if(suffix.has(k))return suffix.get(k);
    }
  }
  function link(r){
    const matches=[r.path,...(r.via||[])].map(locate).filter(x=>x!==undefined);
    if(!matches.length){summary.unmatched++;return;}
    if(matches[0]===null){summary.ambiguous++;return;}
    let id=matches[0];
    r.chain=[];
    while(id!=null){r.chain.push(names.get(id));id=parent.get(id);}
    r.chain.reverse();summary.matched++;
  }
  return {summary,link};
}
function rollupGraph(filename='smap-graph.json'){
  return {name:'smap-imports',generateBundle(){
    const modules=[];
    for(const id of this.getModuleIds()){
      const m=this.getModuleInfo(id);
      if(m&&!m.isExternal)modules.push({id,isEntry:m.isEntry,imports:[...m.importedIds,...m.dynamicallyImportedIds]});
    }
    this.emitFile({type:'asset',fileName:filename,source:JSON.stringify({format:'rollup',modules})});
  }};
}
module.exports={graph,rollupGraph};
