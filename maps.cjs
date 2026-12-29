'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');

const slash = p => p.replaceAll('\\','/');
const readJSON = p => JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const digest = b => createHash('sha256').update(b).digest('hex');
function invariant(b,msg){ if(!b) throw new Error(msg); }
function inside(root, f){
  const part = path.relative(root, f);
  return !path.isAbsolute(part) && part !== '..' && !part.startsWith('..'+path.sep);
}
function local(base,ref,root){
  const url = new URL(ref,pathToFileURL(base));
  invariant(url.protocol==='file:'&&!url.hostname, '只支持本地映射引用，未访问 '+ref.slice(0,100));
  url.hash=''; url.search='';
  const p=fileURLToPath(url);
  invariant(inside(root,p),'引用超出输入目录，请用 --root 指定公共目录');
  invariant(inside(root,fs.realpathSync(p))&&fs.statSync(p).isFile(),'无效或跨目录的映射引用');
  return p;
}
function inline(url){
  const comma=url.indexOf(','), header=url.slice(5,comma);
  invariant(comma>0 && /^(?:application\/(?:json|octet-stream|source-map\+json)|text\/json)(?:;|$)/i.test(header),'不支持的 data URL');
  const s=decodeURIComponent(url.slice(comma+1));
  return /;base64$/i.test(header) ? Buffer.from(s,'base64') : Buffer.from(s);
}
function trailer(js){
  const i=js.lastIndexOf('sourceMappingURL=');
  if(i<0) return '';
  const lead=js.subarray(Math.max(0,i-40),i).toString();
  const block=/\/\*[#@]\s*$/.test(lead);
  if(!block&&!/\/\/[#@]\s*$/.test(lead))return '';
  const tail=js.subarray(i+17).toString().trim();
  if(block&&!tail.endsWith('*/'))return '';
  const result=block?tail.slice(0,-2).trim():tail;
  return /\s/.test(result)?'':result;
}
function sourceName(source,base,root,srcRoot=''){
  if(source==null||/^<[^>]*>$/.test(source))return source;
  let s=slash(source);
  if(srcRoot && !/^[a-z][\w+.-]*:/i.test(s)){
    s=slash(srcRoot).replace(/\/?$/,'/')+s.replace(/^\//,'');
  }
  if(/^[A-Za-z]:\//.test(s))return path.posix.normalize(s);
  if(/^[a-z][\w+.-]*:/i.test(s)){
    if(/^data:/i.test(s))return 'data:'+digest(s).slice(0,16);
    try {return new URL(s).href;}catch{return s;}
  }
  if(s.startsWith('//'))return s;
  if(s.startsWith('/'))return path.posix.normalize(s);
  const dir=slash(path.relative(root,path.dirname(base)));
  // Retain the full query, since loaders can produce different sources for one file.
  const q=s.search(/[?#]/), tail=q<0?'':s.slice(q);
  const p=q<0?s:s.slice(0,q);
  return path.posix.normalize((dir?dir+'/':'')+p)+tail;
}
function originalBounds(doc,stats){
  const table='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const m=doc.mappings, lines=new Map();
  let pos=0, source=0, line=0, col=0;
  function delta(){
    let value=0,factor=1;
    for(let i=0;i<7&&pos<m.length;i++){
      const d=table.indexOf(m[pos++]);
      invariant(d>=0,'无效 VLQ');
      value+=(d&31)*factor;
      if(d<32){
        invariant(value<=0xffffffff,'VLQ 溢出');
        if(value===1)return -2147483648;
        return (value&1?-1:1)*Math.floor(value/2);
      }
      factor*=32;
    }
    throw Error('不完整的 VLQ');
  }
  const has=()=>pos<m.length&&m[pos]!==','&&m[pos]!==';';
  while(pos<m.length){
    if(!has()){pos++;continue;}
    delta();
    if(!has())continue;
    source+=delta(); line+=delta(); col+=delta();
    if(has())delta();
    invariant(!has()&&line>=0&&col>=0&&source>=0&&source<doc.sources.length,'无效原始位置');
    const text=doc.sourcesContent?.[source];
    if(text==null){stats.unchecked++;continue;}
    if(!lines.has(source))lines.set(source,text.split(/\r\n?|\n|\u2028|\u2029/));
    const original=lines.get(source)[line];
    invariant(original!=null&&col<=original.length&&!/[\uDC00-\uDFFF]/.test(original[col]||''),
      '原始位置越界 '+doc.sources[source]+' '+(line+1)+' 行 '+col+' 列');
    stats.checked++;
  }
}
const empty=()=>({version:3,sources:[],mappings:''});
const zero={line:0,column:0};
const before=(a,b)=>a.line<b.line||(a.line===b.line&&a.column<b.column);
function add(a,b){
  invariant(b && Number.isSafeInteger(b.line)&&Number.isSafeInteger(b.column)&&b.line>=0&&b.column>=0,
    '无效 section 偏移');
  const absolute={line:a.line+b.line,column:b.column+(b.line?0:a.column)};
  invariant(Number.isSafeInteger(absolute.line)&&Number.isSafeInteger(absolute.column),'偏移溢出');
  return absolute;
}
function prepare(doc,base,ctx){
  const leaves=[],stack=new Set([base]);
  const rootFile=doc.file;
  let visits=0;
  function walk(m,at,origin,depth,limit){
    invariant(depth<=32&&++visits<50000,'嵌套层数或总分段数过多');
    invariant(m?.version===3,'要求 v3 map');
    if(!Object.hasOwn(m,'sections')){
      invariant(Array.isArray(m.sources)&&typeof m.mappings==='string','平面 map 缺少字段');
      if(ctx.strict)originalBounds(m,ctx.stats);
      leaves.push({offset:origin,map:{version:3,names:m.names??[],mappings:m.mappings,
        ...(ctx.trace?{sourcesContent:m.sourcesContent||[]}:{}),
        sources:m.sources.map(s=>sourceName(s,at,ctx.root,m.sourceRoot))}});
      return;
    }
    invariant(Array.isArray(m.sections)&&!('mappings' in m)&&!('sources' in m),'无效索引式 map');
    const offsets=m.sections.map(s=>add(origin,s.offset));
    for(let i=0;i<offsets.length;i++){
      invariant(!i||before(offsets[i-1],offsets[i]),'分段必须严格递增');
      invariant(!limit||before(offsets[i],limit),'嵌套分段越界');
    }
    // Blood accounts for the file prefix. A nested gap must explicitly end the preceding section.
    if(depth>0&&(!offsets.length||before(origin,offsets[0])))leaves.push({offset:origin,map:empty()});
    m.sections.forEach((s,i)=>{
      invariant(!!s.map!==(typeof s.url==='string'),'section 需提供 map 或 url');
      const next=offsets[i+1]||limit;
      if(s.map)walk(s.map,at,offsets[i],depth+1,next);
      else if(s.url.startsWith('data:'))walk(parseMap(inline(s.url)),at,offsets[i],depth+1,next);
      else{
        const f=local(at,s.url,ctx.root);
        invariant(!stack.has(f),'分段引用成环');
        stack.add(f);
        walk(parseMap(ctx.read(f)),f,offsets[i],depth+1,next);
        stack.delete(f);
      }
    });
  }
  walk(doc,base,zero,0,null);
  return doc.sections ? {version:3,file:rootFile,sections:leaves} : {...leaves[0].map,file:rootFile};
}
const parseMap=b=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
function inputs(arg,options={}){
  const p=fs.realpathSync(arg), dir=fs.statSync(p).isDirectory();
  const root=fs.realpathSync(options.root||(dir?p:path.dirname(p)));
  invariant(inside(root,p),'输入不在 --root 内');
  const files=[];
  function visit(f){
    for(const e of fs.readdirSync(f,{withFileTypes:true})){
      if(e.isSymbolicLink())continue;
      const full=path.join(f,e.name);
      if(e.isDirectory()&&!['.git','node_modules'].includes(e.name))visit(full);
      if(e.isFile()&&/\.(?:[cm]?js|css)$/i.test(e.name))files.push(full);
    }
  }
  if(dir)visit(p);else files.push(p);
  invariant(files.length,'没有 JS 或 CSS 输入');
  return {root,dir,files:files.sort()};
}
function load(file,ctx){
  const js=ctx.read(file), link=trailer(js);
  const embedded=link.startsWith('data:');
  const mapPath=embedded?file:link?local(file,link,ctx.root):file+'.map';
  if(!link&&!fs.existsSync(mapPath))return {missing:true,js};
  invariant(inside(ctx.root,fs.realpathSync(mapPath)),'map 不在输入目录内');
  let prepared=false,target=mapPath;
  // Keep ordinary external maps out of the JS object heap. Only normalize unusual inputs.
  let data=embedded?inline(link):null;
  if(ctx.trace||ctx.strict||ctx.pins||embedded)data??=ctx.read(mapPath);
  const needsNormalize=embedded||ctx.strict||special(mapPath,data);
  let normalized;
  if(needsNormalize||ctx.trace){
    normalized=prepare(parseMap(data??ctx.read(mapPath)),mapPath,ctx);
    invariant(!normalized.file||path.posix.basename(slash(normalized.file))===path.basename(file),'构建文件与 map 文件名不符');
  }
  const changed=ctx.deep&&require('./trace.cjs').compose(normalized,ctx,mapPath);
  if((needsNormalize||changed)&&!ctx.portable){
    target=path.join(ctx.temp,'normalized.map');
    fs.writeFileSync(target,JSON.stringify(normalized,(k,v)=>k==='sourcesContent'?undefined:v));
    prepared=true;
  }
  return {js,mapPath,target,prepared:prepared||ctx.portable,embedded,link,normalized};
}
function special(file,data){
  const keys=['"sections"','"sourceRoot"'];
  // A name like "sections" in a minifier's names[] is not an object property.
  // At block boundaries, choose the normalization path if the value is ambiguous.
  function property(block){
    for(const key of keys){
      let at=block.indexOf(key);
      while(at>=0){
        let end=at+key.length;
        while(end<block.length&&[9,10,13,32].includes(block[end]))end++;
        if(end===block.length||block[end]===58)return true;
        at=block.indexOf(key,at+key.length);
      }
    }
    return false;
  }
  if(data)return property(data)||data[0]===239;
  const fd=fs.openSync(file,'r'),block=Buffer.allocUnsafe(65536+16);
  try{
    let carry=0;
    for(;;){
      const n=fs.readSync(fd,block,carry,65536,null);
      if(!n)return false;
      const s=block.subarray(0,carry+n);
      if((!carry&&s[0]===239)||property(s))return true;
      carry=Math.min(16,s.length);s.copy(block,0,s.length-carry);
    }
  }finally{fs.closeSync(fd);}
}
module.exports={slash,digest,invariant,inside,load,inputs,sourceName,readJSON,trailer,parseMap,inline,local};
