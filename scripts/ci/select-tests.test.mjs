import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const script = new URL('../../.github/select-tests.sh', import.meta.url).pathname;
const select = (...paths) => execFileSync(script, { input: paths.map((p) => `${p}\n`).join(''), encoding: 'utf8' }).split('\n').filter(Boolean);

test('PR CI runs only the jobs a change reaches', () => {
  assert.deepEqual(select('docs/delivery.md', '.claude/agents/merger.md'), []);
  assert.deepEqual(select('apps/desktop/src/App.tsx'), ['js']);
  assert.deepEqual(select('crates/qb-core/src/lib.rs'), ['rust']);
  assert.deepEqual(select('apps/mobile/src-tauri/src/lib.rs'), ['js', 'rust']);
  assert.deepEqual(select('.claude/workflows/build.js'), ['js']);
  assert.deepEqual(select('README.md', 'pnpm-lock.yaml'), ['all']);
});
