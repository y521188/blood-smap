'use strict';
const {graph}=require('./graph.cjs');
const {readJSON,invariant}=require('./maps.cjs');

function dependency(source,lock){
  const s='/'+source,idx=s.lastIndexOf('/node_modules/');
  if(idx<0)return;
  const start=idx+14,parts=s.slice(start).split('/');
  if(!parts[0]||parts[0].startsWith('.'))return;
  const name=parts.slice(0,parts[0][0]==='@'?2:1).join('/');
  const root=s.slice(1,start+name.length);
  const pnpm=s.slice(0,idx).split('/.pnpm/')[1];
  const v=pnpm?.startsWith(name.replace('/','+')+'@')?pnpm.slice(name.length+1).split(/[_(/]/)[0]:null;
  const key=root.slice(root.indexOf('node_modules/'));
  return {name,root,version:lock?.[key]?.version||v||null};
}
function insights(result,opts){
  const index=opts.graph?graph(readJSON(opts.graph)):null;
  const lock=opts.lock?readJSON(opts.lock).packages:null;
  invariant(!opts.lock||lock,'需要 npm package-lock v2/v3 的 packages');
  const sources=new Map(),packages=new Map(),types={js:0,css:0};
  for(const b of result.bundles){
    types[/\.css$/i.test(b.name)?'css':'js']+=b.total;
    for(const r of b.items){
      if(!r.raw)continue;
      index?.link(r);
      if(!sources.has(r.path))sources.set(r.path,[]);
      sources.get(r.path).push({name:b.name,raw:r.raw});
      const dep=[r.path,...(r.via||[])].map(p=>dependency(p,lock)).find(Boolean);
      if(!dep)continue;
      if(!packages.has(dep.name))packages.set(dep.name,new Map());
      const roots=packages.get(dep.name);
      if(!roots.has(dep.root))roots.set(dep.root,{root:dep.root,version:dep.version,raw:0,bundles:new Set()});
      const p=roots.get(dep.root);p.raw+=r.raw;p.bundles.add(b.name);
    }
  }
  result.types=types;
  if(index)result.graph=index.summary;
  result.packages=[...packages.entries()].map(([name,roots])=>{
    const copies=[...roots.values()].map(p=>({...p,bundles:[...p.bundles]}));
    return {name,raw:copies.reduce((n,c)=>n+c.raw,0),copies,versions:[...new Set(copies.map(c=>c.version).filter(Boolean))]};
  }).sort((a,b)=>b.raw-a.raw);
  result.repeated=[];
  for(const [source,chunks] of sources)if(chunks.length>1)
    result.repeated.push({path:source,chunks,raw:chunks.reduce((n,c)=>n+c.raw,0)});
  result.repeated.sort((a,b)=>b.raw-a.raw);
  return result;
}
function comparePackages(old,current){
  const a=new Map(old.packages.map(p=>[p.name,p])),b=new Map(current.packages.map(p=>[p.name,p]));
  const changes=[];
  for(const name of new Set([...a.keys(),...b.keys()])){
    const from=a.get(name),to=b.get(name),delta=(to?.raw||0)-(from?.raw||0);
    const before=from?.copies.length||0,after=to?.copies.length||0;
    const v1=from?.versions||[],v2=to?.versions||[];
    if(delta||before!==after||v1.join()!==v2.join())changes.push({name,delta,before,after,v1,v2});
  }
  return changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta));
}
const signed=n=>(n>0?'+':'')+n.toLocaleString('en-US')+' B';
const safe=s=>'<code>'+String(s).replace(/[\r\n\u0000-\u001f]/g,' ').slice(0,320).replace(/[&<>|@\\\x60*_~[\]()#!]/g,c=>'&#'+c.charCodeAt(0)+';')+'</code>';
function budget(data,opts){
  if(opts['max-growth']===undefined)return;
  const n=Number(opts['max-growth']);
  invariant(data.diff&&Number.isSafeInteger(n)&&n>=0,'--max-growth 需要 --before 和非负整数字节');
  data.budget={limit:n,passed:data.diff.total<=n&&!data.skipped.length&&!data.diff.skipped.length};
}
function markdown(d){
  const diff=d.diff,dups=d.packages.filter(p=>p.copies.length>1);
  const out=['## 构建体积检查 · '+safe(d.label),''];
  if(d.skipped.length||diff?.skipped.length)out.push('⚠ 有文件缺少映射，比较范围不完整。','');
  if(d.budget)out.push('**'+(d.budget.passed?'通过':'未通过')+'**　允许增长 '+d.budget.limit+' B','');
  out.push('| 指标 | 当前 | 相比基线 |','| --- | ---: | ---: |');
  for(const [k,title] of [['total','原始体积'],['unassigned','未归因'],['gzip','gzip'],['brotli','Brotli'],['zstd','Zstandard']]){
    if(d[k]!=null)out.push('| '+title+' | '+d[k].toLocaleString('en-US')+' B | '+(diff?.[k]!=null?signed(diff[k]):'—')+' |');
  }
  if(diff){
    out.push('','### 来源变化 · '+safe(diff.label)+' → '+safe(d.label),'');
    for(const r of diff.changes.slice(0,15))out.push('- '+signed(r.delta)+'　'+safe(r.path));
    if(!diff.changes.length)out.push('已归因来源没有体积变化。');
    if(diff.packages.length)out.push('','### 依赖变化','');
    for(const r of diff.packages.slice(0,12))out.push('- '+safe(r.name)+'　'+signed(r.delta)+'　安装路径 '+r.before+' → '+r.after+
      (r.v1.length||r.v2.length?'　'+safe(r.v1.join(', '))+' → '+safe(r.v2.join(', ')):''));
  }
  out.push('','### 重复项排查','',dups.length+' 个包存在多个安装路径，'+d.repeated.length+' 个来源出现在多个分块。');
  for(const r of dups.slice(0,10))out.push('- '+safe(r.name)+'　'+r.copies.length+' 份　'+safe(r.versions.join(', ')||'版本未知'));
  for(const r of d.repeated.slice(0,10))out.push('- '+safe(r.path)+'　'+r.chunks.length+' 个分块');
  out.push('','按来源路径比较原始字节。重复路径可能对应不同代码，实际下载量取决于加载顺序和缓存。','');
  return out.join('\n');
}
module.exports={insights,comparePackages,markdown,budget};
