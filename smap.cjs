#!/usr/bin/env node
'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {parseArgs}=require('node:util');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {once}=require('node:events');
const {inputs,digest,readJSON,invariant,load,slash}=require('./maps.cjs');
const {bindCoverage,enrich,summary}=require('./metrics.cjs');

const {insights,comparePackages,markdown,budget}=require('./insights.cjs');
async function withEngine(opts,fn) {
  const exe=require('./platform.cjs').select(opts);
  opts.portable=!exe;
  if(!exe)return fn(null);
  const proc=spawn(exe,['--serve'],{windowsHide:true,stdio:['pipe','pipe','inherit']});
  const closed=once(proc,'close');
  closed.catch(()=>{});
  const reader=createInterface({input:proc.stdout,crlfDelay:Infinity});
  const rows=reader[Symbol.asyncIterator]();
  let failure;
  proc.stdin.on('error',err=>{failure=err;});
  try{
    const result=await fn(async function request(file,target,details,prepared){
      if(failure)throw failure;
      const line=JSON.stringify([file,target,details?'runs':'counts',prepared?'prepared':'direct']);
      invariant(Buffer.byteLength(line)<65536,'文件路径太长');
      proc.stdin.write(line+'\n');
      const next=await rows.next();
      invariant(!next.done,'Blood 分析器提前退出');
      const r=JSON.parse(next.value);
      invariant(!r.error,(r.error==='pair'?'JS 与 map 文件名不符':'映射解析失败 '+r.error)+' '+file);
      return r;
    });
    proc.stdin.end();
    const [code]=await closed;
    invariant(code===0,'Blood 分析器异常退出');
    return result;
  }finally{reader.close();if(proc.exitCode===null&&!proc.killed)proc.kill();}
}

async function build(arg,opts,request,temp,protectedPaths){
  const tree=inputs(arg,opts), {files,root}=tree;
  const pins=opts.manifest?readJSON(opts.manifest):null;
  const cov=opts.coverage?bindCoverage(readJSON(opts.coverage),files,root):null;
  const stats={checked:0,unchecked:0};
  const depth={maps:0,levels:0,resolved:0,fallback:0,remote:0,indexed:0,stale:0};
  const previews={included:0,missing:0,omitted:0,remaining:Number(opts['source-limit']??(32*1024*1024))};
  invariant(Number.isSafeInteger(previews.remaining)&&previews.remaining>=0,'源码预算需为非负整数');
  const ctx={...opts,trace:opts.portable||opts.deep||opts.sources,depth,previews,root,coverage:cov,temp,pins,stats,read(p){
    protectedPaths.add(path.resolve(p));
    const bytes=fs.readFileSync(p);
    if(pins){
      const pin=pins[slash(path.relative(root,p))]??pins[slash(path.relative(process.cwd(),p))];
      invariant(pin===digest(bytes),'构建清单缺失或内容不符 '+p);
    }
    return bytes;
  }};
  const bundles=[],skipped=[];
  ctx.work=[];
  for(const f of files){
    const input=load(f,ctx);
    if(input.missing){
      if(!tree.dir||opts['require-maps'])throw Error('未找到映射 '+f);
      skipped.push(slash(path.relative(root,f)));continue;
    }
    protectedPaths.add(path.resolve(input.mapPath));
    const details=!opts.baseline&&opts.compression.keys.length>0||!!cov?.bound.has(f);
    // prepare() has already resolved and checked local links for normalized/encoded URLs.
    const response=opts.portable?null:request(f,input.target,details,input.prepared||!!input.link);
    // Let the native engine decode while libuv compresses this file.
    input.packed={gzip:null};
    if(ctx.compression.keys.length)ctx.compression.measure(input.js,input.packed,ctx.work,true);
    const raw=response?await response:require('./decode.cjs').portable(input.js,input.normalized,details);
    const bundle=enrich(f,input,raw,ctx);
    if(opts.sources||opts.deep)require('./trace.cjs').annotate(bundle,input,ctx);
    bundles.push(bundle);
    if(opts.compression.keys.length)await opts.compression.throttle();
  }
  await opts.compression.finish(ctx.work);
  invariant(bundles.length,'没有配套 map 的 JS 或 CSS 文件');
  if(cov)invariant(bundles.some(b=>b.used!==null),'覆盖率仅命中了被跳过的文件');
  const names=new Set();
  for(const b of bundles)for(const item of b.items)names.add(item.path);
  return insights({engine:opts.portable?'portable':'blood',depth:opts.deep?depth:undefined,previews:opts.sources?previews:undefined,label:path.basename(tree.dir?root:files[0]),...summary(bundles),sources:names.size,
    skipped,ignoredCoverage:cov?.unused||[],validation:opts.strict?stats:null,bundles},opts);
}

function difference(older,current){
  function totals(group){
    const m=new Map();
    for(const b of group.bundles)for(const item of b.items)m.set(item.path,(m.get(item.path)||0)+item.raw);
    return m;
  }
  const a=totals(older),b=totals(current),changes=[];
  for(const source of new Set([...a.keys(),...b.keys()])){
    const from=a.get(source)??0,to=b.get(source)??0;
    if(from!==to)changes.push({path:source,from,to,delta:to-from});
  }
  changes.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)||a.path.localeCompare(b.path));
  const total=current.total-older.total,unassigned=current.unassigned-older.unassigned;
  invariant(total===changes.reduce((n,r)=>n+r.delta,unassigned),'版本差异不守恒');
  return {packages:comparePackages(older,current),...Object.fromEntries(['brotli','zstd'].filter(k=>current[k]!=null).map(k=>[k,current[k]-older[k]])),label:older.label,total,unassigned,gzip:current.gzip==null?null:current.gzip-older.gzip,
    skipped:older.skipped,changes};
}
function render(data){
  const template=fs.readFileSync(path.join(__dirname,'report.html'),'utf8');
  const serialized=JSON.stringify(data).replaceAll('<','\\u003c').replaceAll('>','\\u003e')
    .replaceAll('&','\\u0026').replaceAll('\u2028','\\u2028').replaceAll('\u2029','\\u2029');
  return template.replace('/*__REPORT__*/null',()=>serialized);
}
// Avoid materializing the full UTF-16 report and multiple escaped copies when sources are embedded.
function writePreview(file,data,html){
  const fd=fs.openSync(file,'w');
  const [start,end]=html?fs.readFileSync(path.join(__dirname,'report.html'),'utf8').split('/*__REPORT__*/null'):['','\n'];
  let buf='';
  function push(v){
    buf+=v;
    if(buf.length>=65536){fs.writeFileSync(fd,buf);buf='';}
  }
  function json(v){
    const s=JSON.stringify(v);
    return html?s.replace(/[<>&\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')):s;
  }
  try{
    const {bundles,...rest}=data;
    push(start+json(rest).slice(0,-1)+',"bundles":[');
    for(const [i,b] of bundles.entries()){
      const {items,...meta}=b;
      push((i?',':'')+json(meta).slice(0,-1)+',"items":[');
      for(const [j,row] of items.entries())push((j?',':'')+json(row));
      push(']}');
    }
    push(']}'+end);
    if(buf)fs.writeFileSync(fd,buf);
  }finally{fs.closeSync(fd);}
}
async function analyze(file,opts={}){
  opts={...opts,compression:require('./compress.cjs').scheduler(opts)};
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'smap-inspect-')),protectedPaths=new Set();
  try{
    return await withEngine(opts,async request=>{
      const current=await build(file,opts,request,temp,protectedPaths);
      if(opts.label)current.label=opts.label;
      if(opts.before){
        const old=await build(opts.before,{...opts,baseline:true,coverage:null,sources:false,graph:null,lock:opts['before-lock'],root:opts['before-root'],manifest:opts['before-manifest']},
          request,temp,protectedPaths);
        if(opts['before-label'])old.label=opts['before-label'];
        current.diff=difference(old,current);
      }
      budget(current,opts);
      for(const k of ['manifest','before-manifest','coverage','lock','before-lock','graph'])if(opts[k])protectedPaths.add(path.resolve(opts[k]));
      const outputs=[opts.html,opts.json,opts.markdown,opts.cache].filter(Boolean).map(p=>path.resolve(p));
      const used=new Set();
      for(const p of outputs){
        const canonical=fs.existsSync(p)?fs.realpathSync(p):p;
        const key=process.platform==='win32'?canonical.toLowerCase():canonical;
        invariant(!used.has(key)&&![...protectedPaths].some(f=>process.platform==='win32'?f.toLowerCase()===key:f===key),
          '报告路径与输入或另一份输出冲突');
        used.add(key);
        if(fs.existsSync(p))invariant(fs.lstatSync(p).isFile()&&fs.statSync(p).nlink===1,'拒绝覆盖链接或目录');
      }
      const counts=opts.compression.save();
      if(counts&&opts.cacheStats)Object.assign(opts.cacheStats,counts);
      if(opts.markdown)fs.writeFileSync(opts.markdown,markdown(current),'utf8');
      if(opts.html){
        if(opts.sources)writePreview(opts.html,current,true);
        else fs.writeFileSync(opts.html,render(current),'utf8');
      }
      if(opts.json){
        if(opts.sources)writePreview(opts.json,current,false);
        else fs.writeFileSync(opts.json,JSON.stringify(current,null,2)+'\n','utf8');
      }
      return current;
    });
  }finally{
    const tmp=path.join(temp,'normalized.map');
    if(fs.existsSync(tmp))fs.unlinkSync(tmp);
    fs.rmdirSync(temp);
  }
}
async function main(){
  const options={};
  for(const k of ['jobs','cache','html','json','graph','lock','before-lock','source-limit','markdown','max-growth','root','before','before-root','manifest','before-manifest','coverage','label','before-label'])options[k]={type:'string'};
  for(const k of ['help','strict','require-native','portable','brotli','zstd','deep','sources','gzip','require-maps'])options[k]={type:'boolean'};
  const {values,positionals}=parseArgs({options,allowPositionals:true});
  if(values.help){
    console.log('smap <构建目录或 JS/CSS> [--portable | --require-native] [--jobs 1..8] [--cache sizes.json] [--brotli] [--zstd] [--deep] [--sources] [--source-limit 字节]\n'+
      '  [--graph 打包器依赖图] [--lock package-lock.json] [--before-lock 旧锁文件] [--markdown pr.md] [--max-growth 字节]\n'+
      '  [--before 旧目录或 JS] [--gzip] [--coverage coverage.json]\n'+
      '  [--strict] [--require-maps] [--root 允许读取的根目录] [--before-root 旧版本根目录]\n'+
      '  [--label 版本] [--before-label 旧版本] [--manifest SHA256清单] [--before-manifest 旧清单] [--html report.html] [--json report.json]');
    return;
  }
  invariant(positionals.length===1,'需要一个 JS、CSS 或构建目录。使用 --help 查看参数');
  const cacheStats={};
  const result=await analyze(positionals[0],{...values,cacheStats});
  if(values.cache)console.error('压缩缓存命中 '+cacheStats.hit+' 项，重新计算 '+cacheStats.computed+' 项');
  if(result.skipped.length||result.diff?.skipped.length)console.error('跳过缺失映射的文件，详见 skipped');
  if(result.budget&&!result.budget.passed){console.error('增长超出预算或文件缺少映射');process.exitCode=2;}
  if(values.sources)console.error('报告包含源码。请确认分享范围。');
  if(!values.json&&!values.html&&!values.markdown)process.stdout.write(JSON.stringify(result)+'\n');
  else console.log(result.bundles.length+' 个产物 · '+result.sources+' 个来源 · '+result.total+' B · '+result.engine);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={analyze,render,difference};
