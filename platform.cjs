'use strict';
const path=require('node:path'),fs=require('node:fs');
const {invariant}=require('./maps.cjs');
function select(opts,platform=process.platform,arch=process.arch){
  const id=platform+'-'+arch;
  const name='smap-'+id+(platform==='win32'?'.exe':'');
  const target=process.env.SMAP_BIN||path.join(__dirname,'bin',name);
  invariant(!(opts.portable&&opts['require-native']),'--portable 与 --require-native 冲突');
  if(opts.portable)return null;
  if(!fs.existsSync(target)){
    invariant(!process.env.SMAP_BIN&&!opts['require-native'],'缺少原生引擎 '+target);
    return null;
  }
  invariant(fs.statSync(target).isFile(),'无效引擎 '+target);
  if(platform!=='win32'){
    try{fs.accessSync(target,fs.constants.X_OK);}
    catch{throw Error('原生文件缺少执行权限，请执行 chmod +x "'+target+'" 或使用 --portable');}
  }
  return target;
}
module.exports={select};
