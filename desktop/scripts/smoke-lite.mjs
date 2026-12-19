// Run the lite shell's built-in smoke and print the SMOKE_RESULT summary.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const exe = path.join(DESKTOP, 'release-lite', 'EasyChat2', 'EasyChat2.exe');
if (!fs.existsSync(exe)) {
  console.error(`[smoke:lite] missing ${exe}; run npm run dist:lite first`);
  process.exit(1);
}

const result = spawnSync(exe, [], {
  cwd: path.dirname(exe),
  env: { ...process.env, EASYCHAT2_DESKTOP_SMOKE: '1' },
  encoding: 'utf8',
  timeout: 300000,
  windowsHide: true,
});
const output = `${result.stdout || ''}\n${result.stderr || ''}`;
const marker = output.lastIndexOf('SMOKE_RESULT ');
if (marker < 0) {
  console.error(output.slice(-4000));
  console.error(`[smoke:lite] no SMOKE_RESULT (exit ${result.status})`);
  process.exit(1);
}
const line = output.slice(marker + 'SMOKE_RESULT '.length).split(/\r?\n/)[0];
let parsed = null;
try { parsed = JSON.parse(line); } catch (error) {}
if (!parsed) {
  console.error(`[smoke:lite] unparsable result: ${line.slice(0, 500)}`);
  process.exit(1);
}
console.log(`[smoke:lite] ok=${parsed.ok} screenshot=${parsed.screenshot || ''}`);
if (!parsed.ok) {
  console.log(JSON.stringify(parsed.probe || parsed, null, 2).slice(0, 6000));
  process.exit(1);
}
