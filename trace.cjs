'use strict';
const fs=require('node:fs'),path=require('node:path');
const {inside,parseMap,trailer,inline,local,sourceName,invariant,digest,slash}=require('./maps.cjs');
const {read,encode}=require('./decode.cjs');

function compose(doc,ctx,outer){
  const stats=ctx.depth,cache=new Map(),stack=new Set([fs.realpathSync(outer)]);
  function child(label,content,depth){
    if(!label||!/^\.*[^:]*\.(?:[mc]?js|jsx|tsx?|css)$/i.test(label)||path.isAbsolute(label))return;
    const file=path.resolve(ctx.root,label);
    if(!inside(ctx.root,file))return;
    const embedded=typeof content==='string';
    let ref=embedded?trailer(Buffer.from(content)):'';
    if(!ref&&!fs.existsSync(file+'.map')){
      if(embedded||!fs.existsSync(file))return;
      invariant(inside(ctx.root,fs.realpathSync(file))&&fs.statSync(file).isFile(),'依赖超出根目录或非文件');
      ref=trailer(ctx.read(file));
      if(!ref)return;
    }
    if(ref&&/^(?:https?:)?\/\//i.test(ref)){stats.remote++;return;}
    const data=ref.startsWith('data:');
    if(!data&&fs.existsSync(file)){
      invariant(inside(ctx.root,fs.realpathSync(file))&&fs.statSync(file).isFile(),'跨目录依赖');
      if(embedded&&ctx.read(file).toString('utf8')!==content){stats.stale++;return;}
    }
    const base=data?file:local(file,ref||encodeURIComponent(path.basename(file))+'.map',ctx.root);
    const key=data?file+':'+digest(ref):fs.realpathSync(base);
    invariant(depth<=12&&!stack.has(key),'二次映射成环或过深');
    if(cache.has(key))return cache.get(key);
    invariant(cache.size<10000,'二次映射过多');
    stack.add(key);
    const m=parseMap(data?inline(ref):ctx.read(base));
    invariant(!m.file||path.posix.basename(slash(m.file))===path.basename(file),'依赖 map 文件名不符');
    if(m.sections){stats.indexed++;stack.delete(key);return;}
    invariant(m.version===3&&Array.isArray(m.sources),'二次映射格式错误');
    m.sources=m.sources.map(s=>sourceName(s,base,ctx.root,m.sourceRoot));
    m.sourcesContent=m.sourcesContent||[];
    rewrite(m,depth);
    const rows=new Map();
    read(m,(l,c,k,y,x)=>{
      let line=rows.get(l);
      if(!line)rows.set(l,line=[]);
      line.push({c,k,y,x});
    },true);
    function lookup(l,c){
      const row=rows.get(l);
      if(!row)return;
      let a=0,b=row.length;
      while(a<b){const h=(a+b)>>>1;if(row[h].c<=c)a=h+1;else b=h;}
      return row[a-1];
    }
    const node={m,lookup};
    stack.delete(key);cache.set(key,node);
    stats.maps++;stats.levels=Math.max(stats.levels,depth);
    return node;
  }
  function rewrite(m,depth){
    const children=m.sources.map((s,k)=>child(s,m.sourcesContent[k],depth+1));
    if(!children.some(Boolean))return false;
    const sources=[],sourcesContent=[],index=new Map(),parents=[];
    function id(map,k,parent){
      const key=map.sources[k];
      let r=index.get(key);
      if(!r||key===null){
        r={i:sources.length,via:new Set()};
        index.set(key,r);sources.push(key);sourcesContent.push(map.sourcesContent[k]??null);parents.push(r.via);
      }
      if(parent)r.via.add(parent);
      return r.i;
    }
    let line=0,col=0,src=0,y0=0,x0=0,first=true,result='';
    function emit(l,c,k,y,x){
      if(l!==line){result+=';'.repeat(l-line);line=l;col=0;first=true;}
      if(!first)result+=',';
      first=false;result+=encode(c-col);col=c;
      if(k<0)return;
      let n;
      if(children[k]){
        const inner=children[k],p=inner.lookup(y,x);
        if(p&&p.k>=0&&inner.m.sources[p.k]!=null){
          n=id(inner.m,p.k,m.sources[k]);
          for(const via of inner.m.parents?.[p.k]||[])parents[n].add(via);
          y=p.y;x=p.x;
          if(!depth)stats.resolved++;
        }else if(!depth)stats.fallback++;
      }
      n??=id(m,k);
      result+=encode(n-src)+encode(y-y0)+encode(x-x0);src=n;y0=y;x0=x;
    }
    read(m,emit,true);
    Object.assign(m,{sources,sourcesContent,mappings:result,names:[],parents:parents.map(p=>[...p])});
    return true;
  }
  let changed=false;
  for(const {map} of doc.sections||[{map:doc}])if(rewrite(map,0))changed=true;
  return changed;
}

// A source map anchors positions, not complete syntax nodes. Only mark lines with non-empty output.
function annotate(bundle,input,ctx){
  const byName=new Map(bundle.items.map(r=>[r.path,r]));
  const lines=ctx.sources?input.js.toString('utf8').split(/\r\n?|\n/):null;
  const sections=input.normalized.sections||[{map:input.normalized,offset:{line:0,column:0}}];
  for(const [idx,{map,offset}] of sections.entries()){
    if(map.parents)map.sources.forEach((s,k)=>{
      const r=byName.get(s);
      if(r&&map.parents[k].length)r.via=[...new Set([...(r.via||[]),...map.parents[k]])];
    });
    if(!ctx.sources)continue;
    const marks=map.sources.map(()=>new Set());
    let lastL=-1,lastC=-1,lastK=-1,lastY=-1;
    function point(l,c,k,y){
      if(lastK>=0&&lastC<(lastL===l?c:lines[lastL]?.length))marks[lastK].add(lastY);
      lastL=l;lastC=c;lastK=k;lastY=y;
    }
    read(map,(l,c,k,y)=>point(l+offset.line,c+(l?0:offset.column),k,y),bundle.reordered);
    const end=sections[idx+1]?.offset;
    point(end?.line??-1,end?.column??0,-1,-1);
    for(const [k,s] of map.sources.entries()){
      const r=byName.get(s);
      if(!r||!r.raw)continue;
      const value=map.sourcesContent[k];
      if(typeof value!=='string'){ctx.previews.missing++;continue;}
      const bytes=Buffer.byteLength(value);
      if(bytes>ctx.previews.remaining){ctx.previews.omitted++;continue;}
      const ranges=[];
      for(const y of [...marks[k]].sort((a,b)=>a-b)){
        if(ranges.length&&ranges.at(-1)[1]+1===y+1)ranges.at(-1)[1]++;
        else ranges.push([y+1,y+1]);
      }
      (r.previews??=[]).push({text:value,ranges});
      ctx.previews.remaining-=bytes;ctx.previews.included++;
    }
  }
}
module.exports={compose,annotate};
