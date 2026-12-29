'use strict';
// GitHub Actions adapter. A job summary needs no write token. PR comments are opt-in.
const fs=require('node:fs'),path=require('node:path');
const {analyze}=require('./smap.cjs');
const {markdown}=require('./insights.cjs');
const {readJSON,invariant}=require('./maps.cjs');
async function run(env=process.env,send=fetch){
  const current=env.SMAP_CURRENT,before=env.SMAP_BASE;
  invariant(current&&before,'需要当前和基线构建目录');
  const opts={before,'require-maps':true};
  if(env.SMAP_MAX)opts['max-growth']=env.SMAP_MAX;
  if(env.SMAP_GRAPH)opts.graph=env.SMAP_GRAPH;
  const result=await analyze(current,opts),body=markdown(result);
  if(env.GITHUB_STEP_SUMMARY)fs.appendFileSync(env.GITHUB_STEP_SUMMARY,body+'\n');
  else process.stdout.write(body);
  if(env.SMAP_COMMENT==='true'){
    invariant(env.GITHUB_EVENT_NAME==='pull_request'&&env.SMAP_TOKEN,'评论需要 pull_request 事件与写入权限');
    const event=readJSON(env.GITHUB_EVENT_PATH);
    const repo=env.GITHUB_REPOSITORY,num=event.pull_request.number;
    invariant(event.pull_request.head.repo.full_name===repo&&/^[\w.-]+\/[\w.-]+$/.test(repo)&&Number.isSafeInteger(num),'仅支持同仓库 PR');
    const response=await send('https://api.github.com/repos/'+repo+'/issues/'+num+'/comments',{
      method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.SMAP_TOKEN},
      body:JSON.stringify({body})
    });
    invariant(response.ok,'GitHub 评论写入失败 '+response.status);
  }
  return result.budget&&!result.budget.passed?2:0;
}
if(require.main===module)run().then(c=>process.exitCode=c).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={run};
