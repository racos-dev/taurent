import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// Claude supplies the workflow's arguments and agent primitives at runtime.
const source = await readFile(new URL('../../.claude/workflows/build.js', import.meta.url), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('args', 'agent', 'pipeline', 'log', source.slice(source.indexOf('// ---- settings')));
const pipeline = (items, task) => Promise.all(items.map(task));
const issues = [
  { number: 1, title: 'Desktop fix', implementer: 'codex' },
  { number: 2, title: 'Mobile fix', implementer: 'claude' },
];

test('dry run returns filtered issues, including an empty selection, without any implementation', async () => {
  for (const only of [[2], [99]]) {
    const result = await run({ dryRun: true, only }, async (prompt, options) => {
      assert.equal(options.agentType, 'planner');
      assert.match(prompt, /read-only/);
      return { ready: issues, waitingOnOwner: [] };
    }, pipeline, () => {});
    assert.deepEqual(result, { dryRun: true, ready: issues.filter(issue => only.includes(issue.number)), waitingOnOwner: [] });
  }
});

test('parallel implementation lands serially and reviews an updated head again', async () => {
  const implemented = [];
  const reviews = new Map();
  let merging = false;
  const result = await run({ maxRounds: 1, maxFixRounds: 1 }, async (prompt, options) => {
    if (options.agentType === 'planner') return { ready: issues, waitingOnOwner: [] };
    if (options.agentType === 'cleaner') return 'clean';
    const number = Number(options.label.match(/#(\d+)/)[1]);
    if (options.agentType === 'implementer') {
      implemented.push(number);
      assert.equal(options.model, number === 1 ? 'sonnet' : 'opus');
      return { status: 'done', pr: number + 10, summary: 'done' };
    }
    if (options.agentType === 'reviewer') {
      const count = (reviews.get(number) || 0) + 1;
      reviews.set(number, count);
      if (count === 2) assert.match(prompt, /Re-review: commit 2-1 was approved, then the head changed: main advanced/);
      else assert.doesNotMatch(prompt, /Re-review/);
      return { approved: true, commit: `${number}-${count}`, findings: [] };
    }
    assert.equal(options.agentType, 'merger');
    assert.equal(merging, false);
    merging = true;
    assert.match(prompt, new RegExp(`Reviewed commit: ${number}-${reviews.get(number)}`));
    await new Promise(resolve => setImmediate(resolve));
    merging = false;
    if (number === 2 && reviews.get(number) === 1) return { merged: false, reviewAgain: true, reason: 'main advanced' };
    return { merged: true };
  }, pipeline, () => {});
  assert.deepEqual(implemented.sort(), [1, 2]);
  assert.equal(reviews.get(2), 2);
  assert.deepEqual(result.merged.map(issue => issue.number).sort(), [1, 2]);
});

test('review findings go back to the same PR before merging', async () => {
  let implementations = 0;
  let reviews = 0;
  const result = await run({ maxRounds: 1, only: [1] }, async (prompt, options) => {
    switch (options.agentType) {
      case 'planner': return { ready: issues, waitingOnOwner: [] };
      case 'implementer':
        implementations++;
        if (implementations === 2) assert.match(prompt, /Fix pull request #11[\s\S]*missing validation/);
        return { status: 'done', pr: 11, summary: 'done' };
      case 'reviewer':
        reviews++;
        return reviews === 1
          ? { approved: false, commit: 'first', findings: ['missing validation'] }
          : { approved: true, commit: 'second', findings: [] };
      case 'merger':
        assert.match(prompt, /Reviewed commit: second/);
        return { merged: true };
      case 'cleaner': return 'clean';
      default: assert.fail(options.agentType);
    }
  }, pipeline, () => {});
  assert.equal(implementations, 2);
  assert.deepEqual(result.merged.map(issue => issue.number), [1]);
});

test('a head that keeps changing stops, and its answered issue is reported', async () => {
  let implementations = 0;
  let reviews = 0;
  const result = await run({ only: [1] }, async (prompt, options) => {
    switch (options.agentType) {
      case 'planner': return options.phase === 'Plan'
        ? { ready: issues, waitingOnOwner: [] }
        : { action: 'clarified', note: 'review again' };
      case 'implementer':
        implementations++;
        return { status: 'done', pr: 11, summary: 'done' };
      case 'reviewer': return { approved: true, commit: `head-${++reviews}`, findings: [] };
      case 'merger': return { merged: false, reviewAgain: true, reason: 'main advanced' };
      case 'cleaner': return 'clean';
      default: assert.fail(options.agentType);
    }
  }, pipeline, () => {});
  assert.equal(implementations, 1);
  assert.equal(reviews, 4);
  assert.deepEqual(result.merged, []);
  assert.deepEqual(result.clarified, [{ number: 1, title: 'Desktop fix', note: 'review again', pr: 11 }]);
});

test('issue numbers given as text are the only candidates', async () => {
  for (const args of ['330 281', 330]) {
    const prompts = [];
    await run(args, async (prompt, options) => {
      assert.equal(options.agentType, 'planner');
      prompts.push(prompt);
      return { ready: [], waitingOnOwner: [] };
    }, pipeline, () => {});
    assert.match(prompts[0], new RegExp(`candidates for "ready": ${args === 330 ? '330' : '330, 281'}\\.`));
    assert.match(prompts[0], /left over from a stopped or failed one/);
  }
});
