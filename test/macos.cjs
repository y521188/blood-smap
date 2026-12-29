'use strict';
// Load the installed package. Match its executable to the checked-in manifest and its outputs to Node.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');
const pkg = path.resolve(process.argv[2]);
const data = path.resolve(process.argv[3]);
const cpu = process.argv[4];
const { analyze } = require(path.join(pkg, 'smap.cjs'));
const { select } = require(path.join(pkg, 'platform.cjs'));
const manifest = require('../binaries.json');

async function test() {
  if (cpu !== 'local') {
    assert.equal(process.platform, 'darwin');
    assert.equal(process.arch, cpu);
    assert.equal(execFileSync('uname', ['-m'], {encoding:'utf8'}).trim(), cpu === 'x64' ? 'x86_64' : 'arm64');
  }
  assert.ok(!process.env.SMAP_BIN, 'No engine override allowed');
  const exe = select({'require-native': true});
  assert.equal(path.dirname(exe), path.join(pkg, 'bin'));
  const file = path.basename(exe);
  const hash = createHash('sha256').update(fs.readFileSync(exe)).digest('hex');
  assert.equal(hash, manifest[file].sha256);
  const options = {deep:true, sources:true, gzip:true, brotli:true, zstd:true, 'require-maps':true};
  const timings = [];
  let result;
  for(let i=0; i<3; i++){
    const start = performance.now();
    const d = await analyze(data, {...options, 'require-native':true});
    timings.push(Math.round(performance.now() - start));
    assert.equal(d.engine, 'blood');
    assert.equal(d.bundles.length, 65);
    assert.equal(d.total, 5827998);
    assert.equal(d.mapped, 5610986);
    assert.equal(d.sources, 395);
    assert.equal(d.previews.included, 395);
    if (result) assert.deepEqual(d, result);
    result = d;
  }
  const reference = await analyze(data, {...options, portable:true});
  assert.equal(reference.engine, 'portable');
  assert.deepEqual(result, {...reference,engine:'blood'});
  const ms = [...timings].sort((a,b)=>a-b)[1];
  const report = [
    '## '+process.platform+' · '+process.arch+' · Node '+process.version,
    '',
    'Verified the installed '+file+' binary and its SHA-256 digest.',
    '',
    '| Excalidraw 0.18.1 dev | Result |',
    '| --- | ---: |',
    '| JS/map pairs | 65 |','| Sources | 395 |','| Raw bytes | 5,827,998 |',
    '| Mapped bytes | 5,610,986 |','| Full output compared with portable mode | Exact match |',
    '| Median analysis time | '+ms+' ms |',
    '',
    'Three uncached analysis calls with source previews, map chaining, gzip, Brotli and Zstandard. Includes native process startup. Excludes npm install, Node startup and report serialization.',
    '',
    'Individual runs in milliseconds · '+timings.join(', '), ''
  ].join('\n');
  console.log(report);
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,report);
}
test().catch(err=>{ console.error(err.message.slice(0,1800)); process.exitCode=1; });
