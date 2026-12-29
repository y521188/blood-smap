// Use the Report API on prebuilt assets, without a bundler or browser.
import path from 'node:path';
import {Config, Report} from 'sonda';

const [dest, mode, ...files] = process.argv.slice(2);
const detail = mode === 'detail';
const report = new Report(new Config({
  open: false, deep: detail, gzip: detail, sources: detail,
  format: 'json', outputDir: path.dirname(dest), filename: path.basename(dest, '.json')
}, {integration: 'unknown'}));
for (const file of files) report.addAsset(path.resolve(file), []);
await report.generate();
