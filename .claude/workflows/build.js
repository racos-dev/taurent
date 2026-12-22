export const meta = {
  name: 'build',
  description: 'Build the ready afk issues in parallel: plan (Opus), implement (Codex driven by Sonnet, or Claude Opus when selected), review (Opus), merge on green CI',
  whenToUse: 'In the Taurent repository, to work the open afk issues whose blockers are closed. With no args it builds every ready issue, three at a time. Optional args: dryRun (true lists what is ready, with the implementer of each, and builds nothing), only (a list of issue numbers, for a trial), maxParallel (default 3), maxRounds (default 10).',
  phases: [
    { title: 'Plan', detail: 'planner picks ready issues with independent scope', model: 'opus' },
    { title: 'Implement', detail: 'one implementer per issue, each in its own worktree: Codex builds, or Claude builds when selected', model: 'sonnet' },
    { title: 'Review', detail: 'reviewer approves or returns findings', model: 'opus' },
    { title: 'Merge', detail: 'merge when the review is approved and CI is green', model: 'sonnet' },
    { title: 'Stuck', detail: 'planner decides what happens to a stuck issue', model: 'opus' },
    { title: 'Clean up', detail: 'remove the worktrees no agent is using', model: 'haiku' },
  ],
}

// ---- settings (all optional, passed as args) ----
const opts = args || {}
const MAX_PARALLEL = opts.maxParallel || 3 // issues built at once
const MAX_ROUNDS = opts.maxRounds || 10 // plan-build rounds per run
const MAX_FIX_ROUNDS = opts.maxFixRounds || 3 // build-and-review rounds per issue
const MAX_UPDATES = 3 // branch updates from main (or other head changes) reviewed again per issue, on top of the fix rounds
const MAX_NEW_ISSUES = opts.maxNewIssues ?? 3 // issues the planner may create per run
// `/build 330 281` passes the numbers as text: they are the only issues, as `only` would be.
const ONLY = Array.isArray(opts.only) ? opts.only : typeof args === 'string' || typeof args === 'number' ? (String(args).match(/\d+/g) || []).map(Number) : null
const DRY_RUN = !!opts.dryRun // plan only, build nothing

// ---- what each agent must return ----
const ISSUE = {
  type: 'object',
  properties: { number: { type: 'integer' }, title: { type: 'string' }, implementer: { type: 'string', enum: ['claude', 'codex'] } },
  required: ['number', 'title'],
}
const PLAN = {
  type: 'object',
  properties: {
    ready: { type: 'array', items: ISSUE },
    waitingOnOwner: { type: 'array', items: ISSUE },
  },
  required: ['ready', 'waitingOnOwner'],
}
const IMPL = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['done', 'stuck'] },
    branch: { type: 'string' },
    pr: { type: 'integer' },
    summary: { type: 'string' },
    missing: { type: 'string' },
  },
  required: ['status', 'summary'],
}
const REVIEW = {
  type: 'object',
  properties: {
    approved: { type: 'boolean' },
    commit: { type: 'string' },
    findings: { type: 'array', items: { type: 'string' } },
  },
  required: ['approved', 'commit', 'findings'],
}
const MERGE = {
  type: 'object',
  properties: { merged: { type: 'boolean' }, reason: { type: 'string' }, reviewAgain: { type: 'boolean' } },
  required: ['merged'],
}
const STUCK = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['clarified', 'blocked', 'proposed', 'owner'] },
    newIssue: { type: 'integer' },
    accepted: { type: 'boolean' },
    note: { type: 'string' },
  },
  required: ['action', 'note'],
}

// ---- the run ----
const summary = { merged: [], waiting: [], clarified: [], stuck: [], failed: [], proposed: [], waitingOnOwner: [] }
let newIssues = 0
let mergeTail = Promise.resolve()

// Independent issues are implemented and reviewed in parallel, but land one at a time.
async function mergeOne(pr, issue, commit) {
  const previous = mergeTail
  let release
  mergeTail = new Promise((resolve) => { release = resolve })
  await previous
  try {
    return await agent(`Merge pull request #${pr} for issue #${issue.number}. Reviewed commit: ${commit}`, {
      label: `merge #${issue.number}`, phase: 'Merge', agentType: 'merger', model: 'sonnet', effort: 'low', schema: MERGE,
    })
  } finally {
    release()
  }
}

async function decideStuck(issue, report, pr) {
  const mayCreate = newIssues < MAX_NEW_ISSUES
  if (mayCreate) newIssues++ // reserve the slot before waiting
  const d = await agent(
    `Task: decide on a stuck issue.\nIssue #${issue.number}: ${issue.title}\n` +
      `The implementer reported: ${report}\n` +
      (pr ? `Its pull request is #${pr}.\n` : '') +
      (mayCreate ? '' : 'You may not create more issues in this run: choose "clarified", "blocked" or "owner".\n') +
      'Return action, newIssue (when you created one), accepted (when you created one), and a one-line note.',
    { label: `stuck #${issue.number}`, phase: 'Stuck', agentType: 'planner', model: 'opus', effort: 'high', schema: STUCK },
  )
  if (mayCreate && !(d && d.action === 'proposed')) newIssues-- // slot not used
  if (d && d.newIssue) summary.proposed.push({ number: d.newIssue, for: issue.number, accepted: !!d.accepted })
  const outcome = !d ? 'stuck' : d.action === 'clarified' ? 'clarified' : d.action === 'blocked' ? 'waiting' : 'stuck'
  return { issue, outcome, note: d ? d.note : 'planner did not answer', pr }
}

// One issue: build (or fix), review, merge. Repeats up to MAX_FIX_ROUNDS times.
// A stuck implementer whose question the planner can answer from the plan carries on once, in the same run.
// One that has to wait for another issue goes back to the queue and is picked up in a later round.
async function buildOne(issue) {
  const tag = `#${issue.number}`
  const by = issue.implementer || 'codex'
  const implementer = `Implementer: ${by}\n` // the planner's routing, from the issue's implementer label
  const model = by === 'claude' ? 'opus' : 'sonnet' // Claude builds when selected; Sonnet drives Codex
  let task = `${implementer}Build issue #${issue.number}: ${issue.title}`
  let pr = null
  let branch = null
  let clarified = false
  let last = ''
  let recheck = '' // set when an approved head changed: what the next review covers
  let updates = 0

  for (let round = 1; round <= MAX_FIX_ROUNDS; round++) {
    if (!recheck) {
      const impl = await agent(task, {
        label: `${pr ? 'fix' : 'implement'} ${tag} (${by}) round ${round}`, phase: 'Implement', agentType: 'implementer', model, isolation: 'worktree', schema: IMPL,
      })
      if (!impl) return decideStuck(issue, 'the implementer did not return', pr)
      if (impl.pr) pr = impl.pr
      if (impl.branch) branch = impl.branch

      if (impl.status === 'stuck' || !pr) {
        const report = impl.missing || impl.summary
        const d = await decideStuck(issue, report, pr)
        if (d.outcome !== 'clarified' || clarified) return d
        clarified = true
        task =
          implementer +
          `Continue issue #${issue.number}: ${issue.title}\n` +
          (pr ? `Its pull request is #${pr}${branch ? ` (branch ${branch})` : ''}.\n` : '') +
          `You stopped because: ${report}\n` +
          `The planner answered: ${d.note}\n` +
          'Read the planner\'s comment on the issue, then carry on and finish, including the checks you could not run.'
        round-- // an answered question does not use up a round
        continue
      }
    }

    const review = await agent(`Review pull request #${pr} for issue #${issue.number}: ${issue.title}${recheck}`, {
      label: `review ${tag} round ${round}`, phase: 'Review', agentType: 'reviewer', model: 'opus', effort: 'high', isolation: 'worktree', schema: REVIEW,
    })
    if (!review) return decideStuck(issue, 'the reviewer did not return', pr)
    recheck = ''

    let findings = review.findings
    if (review.approved && !review.commit) findings = ['Review omitted the approved commit SHA.']
    if (review.approved && review.commit) {
      const merge = await mergeOne(pr, issue, review.commit)
      if (merge && merge.merged) return { issue, outcome: 'merged', pr }
      if (merge && merge.reviewAgain) {
        const reason = merge.reason || 'the head changed'
        if (++updates > MAX_UPDATES) return decideStuck(issue, `The approved head changed more than ${MAX_UPDATES} times. Last reason: ${reason}`, pr)
        recheck = `\nRe-review: commit ${review.commit} was approved, then the head changed: ${reason}`
        round-- // a changed head does not use up a fix round
        continue
      }
      findings = [`The pull request could not be merged: ${(merge && merge.reason) || 'the merger did not return'}`]
    }
    last = findings.join(' | ')
    task =
      implementer +
      `Fix pull request #${pr}${branch ? ` (branch ${branch})` : ''} for issue #${issue.number}: ${issue.title}\n` +
      'Address exactly these findings and nothing else, then push to the same branch.\n' +
      'A failed CI check is yours to fix only if this pull request caused it; if it did not, change no code, note the failure in the pull request and push nothing.\n- ' +
      findings.join('\n- ')
  }
  return decideStuck(issue, `Not approved or not mergeable after ${MAX_FIX_ROUNDS} rounds. Last findings: ${last}`, pr)
}

const gaveUp = new Set() // issues not to pick again in this run
const turns = new Map() // issue number -> how many times this run built it

for (let round = 1; round <= MAX_ROUNDS; round++) {
  const plan = await agent(
    'Task: choose ready issues.' +
      (DRY_RUN
        ? ' Dry-run: use read-only commands; do not change labels, issues, or branches.'
        : ' No agent of this build is working now, so an `in-progress` label is left over from a stopped or failed one: first remove it from every open issue that has it.') +
      (ONLY ? ` Consider only these issue numbers as candidates for "ready": ${ONLY.join(', ')}.` : '') +
      ' Return ready (each with its implementer) and waitingOnOwner.',
    { label: `plan round ${round}`, phase: 'Plan', agentType: 'planner', model: 'opus', effort: 'high', schema: PLAN },
  )
  if (!plan) {
    log('The planner did not return; stopping.')
    break
  }
  summary.waitingOnOwner = plan.waitingOnOwner
  const selected = plan.ready.filter((i) => !ONLY || ONLY.includes(i.number))
  if (DRY_RUN) return { dryRun: true, ready: selected, waitingOnOwner: plan.waitingOnOwner }

  const candidates = selected.filter((i) => !gaveUp.has(i.number))
  const ready = candidates.slice(0, MAX_PARALLEL)
  if (!ready.length) {
    log('No ready afk issues.')
    break
  }
  if (candidates.length > ready.length) {
    log(`${candidates.length - ready.length} more ready issues wait for the next round (limit ${MAX_PARALLEL} at once).`)
  }
  log(`Round ${round}: ${ready.map((i) => `#${i.number} (${i.implementer || 'codex'})`).join(', ')}`)

  const results = (await pipeline(ready, (issue) => buildOne(issue))).filter(Boolean)
  let merged = false
  for (const r of results) {
    const row = { number: r.issue.number, title: r.issue.title, note: r.note, pr: r.pr }
    turns.set(row.number, (turns.get(row.number) || 0) + 1)
    // this turn replaces what an earlier round reported
    summary.waiting = summary.waiting.filter((w) => w.number !== row.number)
    summary.clarified = summary.clarified.filter((c) => c.number !== row.number)
    if (r.outcome === 'waiting') {
      // back in the queue: the planner lists it as ready again once its new blocker is closed
      summary.waiting.push(row)
      continue
    }
    gaveUp.add(r.issue.number)
    if (r.outcome === 'merged') {
      summary.merged.push({ number: r.issue.number, title: r.issue.title, pr: r.pr })
      merged = true
    } else if (r.outcome === 'clarified') {
      summary.clarified.push(row) // its pull request stays open for a later round or the next run
      if (turns.get(row.number) < 2) gaveUp.delete(row.number) // one more turn, if this run has a later round
    } else if (r.outcome === 'stuck') {
      summary.stuck.push(row)
    } else {
      summary.failed.push(row)
    }
  }
  if (results.length < ready.length) log(`${ready.length - results.length} issues were dropped by an error; see /workflows.`)

  // Every agent of this round has finished, so only worktrees of other sessions are still locked.
  const cleanup = await agent('Remove the worktrees no agent is using.', {
    label: `clean up round ${round}`, phase: 'Clean up', agentType: 'cleaner', model: 'haiku',
  })
  log(`Clean up: ${cleanup || 'the cleaner did not return'}`)

  if (!merged) {
    log('Nothing merged this round; stopping so the same issues are not retried in a loop.')
    break
  }
}

return summary
