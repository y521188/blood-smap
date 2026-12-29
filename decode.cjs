'use strict';
// Reuse one streaming VLQ reader for the portable engine and optional source inspection.
const {invariant}=require('./maps.cjs');
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const chars=new Int16Array(128).fill(-1);
for(let i=0;i<64;i++)chars[alphabet.charCodeAt(i)]=i;
function read(doc,emit,sort=false){
  const m=doc.mappings,names=doc.names?.length||0;
  invariant(doc.version===3 && typeof m==='string'&&Array.isArray(doc.sources),'无效的 v3 map');
  let p=0,line=0,col=0,s=0,y=0,x=0,id=0;
  function delta(){
    let a=0,fac=1;
    while(p<m.length&&fac<=1073741824){
      const d=chars[m.charCodeAt(p++)];
      if(!(d>=0))break;
      a+=(d&31)*fac;
      if(d<32&&a<=0xffffffff)return a===1?-2147483648:(a&1?-(a>>>1):a>>>1);
      fac*=32;
    }
    throw Error('无效 VLQ');
  }
  const more=()=>p<m.length&&m[p]!==','&&m[p]!==';';
  let row=[];
  function flush(){
    if(sort){
      row.sort((a,b)=>a[0]-b[0]);
      for(const point of row)emit(line,...point);
      row=[];
    }
  }
  while(p<m.length){
    if(m[p]===';'){flush();p++;line++;col=0;continue;}
    const width=delta();
    if(width<0&&!sort)throw Object.assign(Error('逆序映射'),{unordered:true});
    col+=width;
    invariant(col>=0,'负生成列');
    let k=-1;
    if(more()){
      s+=delta();y+=delta();x+=delta();k=s;
      invariant(s>=0&&s<doc.sources.length&&y>=0&&x>=0,'原始位置无效');
      if(more()){id+=delta();invariant(id>=0&&id<names,'无效名称下标');}
    }
    if(sort)row.push([col,k,y,x]);
    else emit(line,col,k,y,x);
    if(p<m.length&&m[p]!==';'){
      invariant(m[p++]===','&&more(),'无效段分隔符');
    }
  }
  flush();
}
function encode(value){
  let v=Math.abs(value)*2+(value<0?1:0),s='';
  do{const d=v%32;v=Math.floor(v/32);s+=alphabet[d+(v?32:0)];}while(v);
  return s;
}
function portable(buffer,doc,details){
  const js=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer);
  const lines=[0],ends=[];
  const nl=/\r\n?|\n/g;
  for(let hit;(hit=nl.exec(js));){ends.push(hit.index);lines.push(nl.lastIndex);}
  ends.push(js.length);
  function at(l,c){
    const p=lines[l]+c;
    invariant(Number.isSafeInteger(p)&&c>=0&&p<=ends[l]&&!(js.charCodeAt(p)>=0xdc00&&js.charCodeAt(p)<=0xdfff),'生成位置越界');
    return p;
  }
  const sections=doc.sections||[{offset:{line:0,column:0},map:doc}];
  function run(sort){
    const r={sources:[],bytes:[],runs:[],segments:0,sections:doc.sections?.length||0,
      prefix:0,newline:0,unmapped:0,total:buffer.length,reordered:sort};
    let pos=0,byte=0,owner=-2,line=0;
    function account(end){
      invariant(end>=pos,'section 交错');
      if(pos===end)return;
      const n=Buffer.byteLength(js.slice(pos,end));
      if(owner<0)r[owner===-1?'unmapped':'prefix']+=n;
      else{
        r.bytes[owner]+=n;
        if(details){
          const a=r.runs,i=a.length;
          if(i&&a[i-1]===owner&&a[i-2]===byte)a[i-2]+=n;
          else a.push(byte,byte+n,owner);
        }
      }
      pos=end;byte+=n;
    }
    function advance(l,to){
      while(line<l){
        account(ends[line]);pos=lines[++line];
        const gap=pos-ends[line-1];byte+=gap;r.newline+=gap;owner=-2;
      }
      account(to);
    }
    for(const [i,{map,offset:o}] of sections.entries()){
      const next=sections[i+1]?.offset;
      const limit=next?at(next.line,next.column):js.length;
      advance(o.line,at(o.line,o.column));owner=-2;
      const base=r.sources.length;
      for(const s of map.sources){r.sources.push(s);r.bytes.push(0);}
      read(map,(l,c,k)=>{
        const abs=l+o.line,idx=at(abs,c+(l?0:o.column));
        invariant(idx<=limit,'映射超出 section');
        advance(abs,idx);owner=k<0?-1:k+base;r.segments++;
      },sort);
    }
    advance(lines.length-1,js.length);
    invariant(byte===buffer.length,'可移植引擎字节校验失败');
    return r;
  }
  try{return run(false);}catch(e){if(!e.unordered)throw e;return run(true);}
}
module.exports={read,encode,portable};
