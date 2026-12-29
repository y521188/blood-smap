'use strict';
const {run}=require('./ci.cjs');
const fs=require('node:fs'),assert=require('node:assert/strict'),path=require('node:path');
async function test(){
 const dir=path.join(__dirname,'.work/studio-demo');
 const summary=path.join(dir,'job-summary.md');
 const evt=path.join(dir,'event.json');
 const env={SMAP_BASE:path.join(dir,'old'),SMAP_CURRENT:path.join(dir,'dist'),GITHUB_STEP_SUMMARY:summary,SMAP_MAX:'0'};
 fs.writeFileSync(summary,'');
 const calls=[];
 const mock=async(url,req)=>{calls.push({url,req});return {ok:true};};
 assert.equal(await run(env,mock),2);assert.equal(calls.length,0);
 assert.match(fs.readFileSync(summary,'utf8'),/未通过/);
 env.SMAP_COMMENT='true';env.SMAP_TOKEN='mock';env.SMAP_MAX='4096';
 env.GITHUB_EVENT_NAME='pull_request';env.GITHUB_REPOSITORY='team/app';env.GITHUB_EVENT_PATH=evt;
 function event(repo){fs.writeFileSync(evt,JSON.stringify({pull_request:{number:12,head:{repo:{full_name:repo}}}}));}
 event('fork/app');await assert.rejects(run(env,mock),/同仓库/);
 event('team/app');assert.equal(await run(env,mock),0);
 assert.equal(calls.length,1);assert.equal(calls[0].url,'https://api.github.com/repos/team/app/issues/12/comments');
 assert.match(JSON.parse(calls[0].req.body).body,/来源变化/);
 console.log('Job summary, budget, same-repo comment mock, fork rejection passed');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
