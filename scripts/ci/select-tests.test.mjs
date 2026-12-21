import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

const script = new URL('../../.github/select-tests.sh', import.meta.url).pathname;
const select = (...paths) => execFileSync(script, { input: paths.map((p) => `${p}\n`).join(''), encoding: 'utf8' }).split('\n').filter(Boolean);

test('PR CI runs only the jobs a change reaches', () => {
  assert.deepEqual(select('docs/delivery.md', '.claude/agents/merger.md'), []);
  assert.deepEqual(select('apps/desktop/src/App.tsx'), ['desktop', 'js']);
  assert.deepEqual(select('apps/mobile/src/App.tsx'), ['js', 'mobile']);
  assert.deepEqual(select('packages/shared/src/index.ts'), ['desktop', 'js', 'mobile']);
  assert.deepEqual(select('scripts/ci/check-versions.mjs'), ['js']);
  assert.deepEqual(select('packaging/flatpak/app.desktop'), ['packaging']);
  assert.deepEqual(select('crates/qb-core/src/lib.rs'), ['rust']);
  assert.deepEqual(select('apps/mobile/src-tauri/src/lib.rs'), ['js', 'mobile', 'rust']);
  assert.deepEqual(select('.claude/workflows/build.js'), ['js']);
  assert.deepEqual(select('README.md', 'pnpm-lock.yaml'), ['all']);
});
