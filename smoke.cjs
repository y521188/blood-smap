'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {analyze}=require('./smap.cjs');
(async()=>{
 const current=path.join(__dirname,'example/current'),before=path.join(__dirname,'example/base');
 const opts={before,gzip:true,brotli:true,zstd:true,deep:true,sources:true,'max-growth':1024};
 const native=await analyze(current,opts),portable=await analyze(current,{...opts,portable:true});
 assert.equal(portable.engine,'portable');
 assert.deepEqual(native.bundles,portable.bundles);
 assert.deepEqual(native.diff,portable.diff);
 assert.equal(portable.total,fs.statSync(path.join(current,'app.js')).size+fs.statSync(path.join(current,'app.css')).size);
 assert.equal(portable.diff.total,portable.total-fs.statSync(path.join(before,'app.js')).size);
 assert.equal(portable.budget.passed,true);
 assert.equal(portable.previews.included,2);
 assert.ok(portable.types.js>0&&portable.types.css>0&&portable.brotli>0&&portable.zstd>0);
 console.log('Smoke OK',process.platform,process.arch,native.engine,portable.engine);
})().catch(e=>{console.error(e);process.exitCode=1;});
