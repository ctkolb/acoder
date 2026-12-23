// The report validator of the toy project: node tools/validate-report.mjs --report <report.json> --tag <tag>.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const after = flag => args[args.indexOf(flag) + 1];
const file = after('--report');
const tag = after('--tag');
try {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  if (report.session !== tag) throw new Error('session differs from the tag');
  if (!['ready', 'blocked', 'complete', 'incomplete'].includes(report.status)) throw new Error('status is not allowed');
  const last = readFileSync(file.replace(/\.json$/, '.md'), 'utf8').trimEnd().split('\n').at(-1);
  if (last !== `END OF REPORT ${tag} 0`) throw new Error('completion marker is missing');
  console.log(`report-ok ${tag}`);
} catch (error) {
  console.log(`report-invalid ${error.message}`);
  process.exit(1);
}
