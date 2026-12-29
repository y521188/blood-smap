'use strict';
const {slash,invariant,sourceName}=require('./maps.cjs');
const path=require('node:path');

function bindCoverage(payload,files,root){
  const entries=Array.isArray(payload)?payload:payload?.result;
  invariant(Array.isArray(entries),'预期 Chrome Coverage 导出的数组或 V8 result');
  const bound=new Map(), unused=[];
  const paths=files.map(file=>({file,parts:slash(path.relative(root,file)).split('/').reverse()}));
  for(const entry of entries){
    if(!entry?.url){unused.push('(no url)');continue;}
    let url;
    try{url=decodeURIComponent(new URL(slash(entry.url),'file:///').pathname);}
    catch{unused.push(entry.url);continue;}
    const suffix=url.split('/').reverse();
    let best=0,candidates=[];
    for(const {file,parts} of paths){
      let score=0;
      while(score<parts.length && parts[score]===suffix[score])score++;
      if(score>best){best=score;candidates=[file];}
      else if(best&&score===best)candidates.push(file);
    }
    if(!best){unused.push(entry.url);continue;}
    invariant(candidates.length===1,'覆盖率文件名匹配不唯一 '+entry.url);
    const file=candidates[0];
    if(!bound.has(file))bound.set(file,[]);
    bound.get(file).push(entry);
  }
  invariant(bound.size,'覆盖率没有匹配任何输入');
  return {bound,unused};
}
// Take the innermost V8 range at each position. Zero-count blocks carve holes in outer ranges.
function nested(functions){
  const spans=functions.flatMap(f=>f.ranges).map(r=>({a:r.startOffset,b:r.endOffset,hit:r.count>0}));
  spans.sort((x,y)=>x.a-y.a||y.b-x.b);
  const stack=[],out=[];
  let p=0;
  function step(q){
    if(q>p&&stack.at(-1)?.hit)out.push([p,q]);
    p=q;
  }
  for(const s of spans){
    invariant(Number.isSafeInteger(s.a)&&s.a>=0&&Number.isSafeInteger(s.b)&&s.b>=s.a,'V8 区间无效');
    while(stack.length&&stack.at(-1).b<=s.a){step(stack.at(-1).b);stack.pop();}
    invariant(!stack.length||s.b<=stack.at(-1).b,'交错的 V8 区间');
    step(s.a);stack.push(s);
  }
  while(stack.length){step(stack.at(-1).b);stack.pop();}
  return out;
}
function coverage(entries,js){
  if(!entries)return null;
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(js);
  const units=[];
  for(const entry of entries){
    for(const key of ['text','source']){
      if(typeof entry[key]==='string')invariant(entry[key]===text,'覆盖率文本与 JS 版本不一致 '+entry.url);
    }
    if(Array.isArray(entry.functions)){
      for(const f of entry.functions)for(const r of f.ranges)invariant(
        Number.isSafeInteger(r.count)&&r.count>=0&&r.endOffset<=text.length,'V8 覆盖率越界');
      for(const span of nested(entry.functions))units.push(span);
    }else{
      invariant(Array.isArray(entry.ranges),'覆盖率缺少 ranges 或 functions');
      for(const r of entry.ranges)units.push([r.start,r.end]);
    }
  }
  units.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const joined=[];
  for(const [a,b] of units){
    invariant(Number.isSafeInteger(a)&&Number.isSafeInteger(b)&&a>=0&&b>=a&&b<=text.length,'覆盖率范围越界');
    if(a===b)continue;
    invariant(!/[\uDC00-\uDFFF]/.test(text[a]||'')&&!/[\uDC00-\uDFFF]/.test(text[b]||''),'覆盖率截断代理对');
    if(joined.length&&a<=joined.at(-1)[1])joined.at(-1)[1]=Math.max(b,joined.at(-1)[1]);
    else joined.push([a,b]);
  }
  let last=0,offset=0;
  function convert(i){
    offset+=Buffer.byteLength(text.slice(last,i));
    last=i;
    return offset;
  }
  return joined.map(([a,b])=>[convert(a),convert(b)]);
}
function enrich(file,input,report,ctx){
  const {js,mapPath,prepared}=input;
  const name=slash(path.relative(ctx.root,file));
  const entries=ctx.coverage?.bound.get(file);
  const hit=coverage(entries,js);
  const {sources,bytes,total,runs}=report;
  invariant(total===js.length&&sources.length===bytes.length,'JS 长度或来源数组不一致');
  const groups=new Map();
  const byIndex=sources.map((source,i)=>{
    const label=source===null?'[anonymous '+name+' #'+i+']':prepared?source:sourceName(source,mapPath,ctx.root);
    if(!groups.has(label))groups.set(label,{path:label,raw:0,used:hit?0:null,gzip:null});
    const rec=groups.get(label);
    rec.raw+=bytes[i];return rec;
  });
  const items=Array.from(groups.values());
  const mapped=bytes.reduce((a,b)=>a+b,0);
  invariant(mapped+report.prefix+report.newline+report.unmapped===total,'字节校验失败 '+name);
  const keys=ctx.baseline?[]:ctx.compression.keys;
  const packed=input.packed;
  if(keys.length||hit){
    let p=0,prev=0,assigned=0;
    if(keys.length)for(const rec of items){rec.buffer=null;rec.cursor=0;}
    const counted=new Float64Array(sources.length);
    for(let i=0;i<runs.length;i+=3){
      const a=runs[i],b=runs[i+1],k=runs[i+2],rec=byIndex[k];
      invariant(rec&&a>=prev&&a<b&&b<=total,'区间顺序或范围错误');
      prev=b;assigned+=b-a;counted[k]+=b-a;
      if(keys.length){
        if(!rec.buffer&&b-a===rec.raw){
          rec.buffer=js.subarray(a,b);rec.cursor=b-a;
        }else{
          rec.buffer??=Buffer.allocUnsafe(rec.raw);
          rec.cursor+=js.copy(rec.buffer,rec.cursor,a,b);
        }
      }
      if(hit){
        while(p<hit.length&&hit[p][1]<=a)p++;
        for(let j=p;j<hit.length&&hit[j][0]<b;j++)
          rec.used+=Math.max(0,Math.min(b,hit[j][1])-Math.max(a,hit[j][0]));
      }
    }
    invariant(assigned===mapped&&bytes.every((n,i)=>counted[i]===n),'区间不完整 '+name);
    if(keys.length)for(const rec of items){
      invariant(rec.cursor===rec.raw,'压缩数据不完整');
      ctx.compression.measure(rec.buffer||Buffer.alloc(0),rec,ctx.work);
      delete rec.buffer;delete rec.cursor;
    }
  }
  const used=hit?items.reduce((s,r)=>s+r.used,0):null;
  return Object.assign(packed,{name,total,mapped,unassigned:total-mapped,used,coverageVerified:
    hit?entries.every(e=>typeof e.source==='string'||typeof e.text==='string'):null,
    items,segments:report.segments,sections:report.sections,
    reordered:report.reordered,inline:input.embedded});
}
function summary(files){
  const sum=k=>files.reduce((n,f)=>n+(f[k]??0),0);
  return {...Object.fromEntries(['brotli','zstd'].filter(k=>files.every(f=>f[k]!=null)).map(k=>[k,sum(k)])),total:sum('total'),mapped:sum('mapped'),unassigned:sum('unassigned'),
    gzip:files.every(f=>f.gzip!=null)?sum('gzip'):null,
    used:files.some(f=>f.used!=null)?sum('used'):null,
    measured:files.reduce((s,f)=>s+(f.used!=null?f.mapped:0),0)};
}
module.exports={bindCoverage,coverage,enrich,summary};
