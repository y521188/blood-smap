'use strict';
const z=require('node:zlib'),fs=require('node:fs'),os=require('node:os');
const {invariant,digest,readJSON}=require('./maps.cjs');
const methods={
  gzip:['gzip',{level:6}],
  brotli:['brotliCompress',{params:{[z.constants.BROTLI_PARAM_QUALITY]:4}}],
  zstd:['zstdCompress',{params:{[z.constants.ZSTD_c_compressionLevel]:3}}]
};
const version='smap-compression-v2/g6-b4-z3/'+[process.versions.node,process.versions.zlib,process.versions.brotli,process.versions.zstd].join('/');
function scheduler(opts){
  const keys=Object.keys(methods).filter(k=>opts[k]);
  const limit=Number(opts.jobs??Math.min(2,os.availableParallelism()));
  invariant(Number.isInteger(limit)&&limit>=1&&limit<=8,'--jobs 取值为 1 到 8');
  if(opts.zstd)invariant(z.zstdCompressSync,'请使用 Node 24 的 Zstandard 支持');
  const cache=opts.cache;
  invariant(!cache||keys.length,'--cache 需要至少一种压缩算法');
  let prior=new Map();
  if(cache&&fs.existsSync(cache)){
    const doc=readJSON(cache);
    invariant(doc?.format==='smap-compression','缓存路径已被其他文件占用');
    if(doc.version===version&&Array.isArray(doc.rows))prior=new Map(doc.rows);
  }
  const values=new Map(),pending=new Map(),queue=[];
  let running=0,waiting=0,error=null,hit=0,computed=0;
  const wake=[];
  function pump(){
    while(running<limit&&queue.length){
      const {method,options,buf,resolve,reject}=queue.shift();
      running++;
      const done=(err,value)=>{
        running--;waiting-=buf.length;
        if(err)reject(err);else resolve(value.length);
        if(wake.length)wake.shift()();
        pump();
      };
      try{z[method](buf,options,done);}catch(e){done(e);}
    }
  }
  function enqueue(k,buf,key){
    const [method,options]=methods[k];
    if(key){
      const n=values.get(key)??prior.get(key);
      if(Number.isSafeInteger(n)&&n>0){hit++;values.set(key,n);return n;}
      if(pending.has(key)){hit++;return pending.get(key);}
    }
    computed++;
    function record(n){if(key){values.set(key,n);pending.delete(key);}return n;}
    // Node's async Zstd writer may omit the input size from its frame. Preserve one-shot byte counts.
    if(limit===1||buf.length<32768||k==='zstd')
      return record(z[method+'Sync'](buf,options).length);
    waiting+=buf.length;
    const p=new Promise((resolve,reject)=>{
      queue.push({method,options,buf,resolve,reject});pump();
    }).then(record,e=>{error??=e;});
    if(key)pending.set(key,p);
    return p;
  }
  function measure(buf,rec,group,whole=false){
    const hash=cache||opts.before&&whole?digest(buf):'';
    for(const k of keys){
      rec[k]=0;
      if(!whole&&!buf.length)continue;
      const n=enqueue(k,buf,hash&&k+':'+hash);
      if(typeof n==='number')rec[k]=n;
      else group.push(n.then(value=>{rec[k]=value;}));
    }
  }
  async function throttle(){
    while(waiting>6*1024*1024||queue.length>6)await new Promise(r=>wake.push(r));
    if(error)throw error;
  }
  async function finish(group){
    await Promise.all(group);
    if(error)throw error;
  }
  function save(){
    if(!cache)return;
    const tmp=cache+'.'+process.pid+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify({format:'smap-compression',version,rows:[...values].sort(([a],[b])=>a.localeCompare(b))}),{flag:'wx',mode:0o600});
    try{fs.renameSync(tmp,cache);}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
    return {hit,computed};
  }
  return {keys,measure,throttle,finish,save};
}
module.exports={scheduler};
