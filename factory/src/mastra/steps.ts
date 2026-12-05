// Build-to-gate steps, shared by onboard-city and improve.
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { RequestContext } from '@mastra/core/request-context'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { APP, ROOT, TRAIN, allowedPath, appWorktree, checkLines, cityOf, git, ledger, readJob, runGate, writeBoard, writeJob } from './lib.ts'

export const CheckLine = z.object({ id: z.string(), pass: z.boolean(), summary: z.string() })
export const State = z.object({
  checks: z.array(CheckLine).default([]),
  jobId: z.string(), onboard: z.boolean().default(false), try: z.number().default(0), wt: z.string().default(''), branch: z.string().default(''),
  spec: z.string().default(''), files: z.array(z.string()).default([]),
  approve: z.boolean().default(false), issues: z.array(z.string()).default([]),
  passed: z.boolean().default(false), done: z.boolean().default(false), note: z.string().default(''), receipt: z.string().default(''),
})
type S = z.infer<typeof State>
const step = (id: string, description: string, execute: (a: any) => Promise<S>, extra: object = {}) =>
  createStep({ id, description, inputSchema: State, outputSchema: State, execute, ...extra })

const GEN = { modelSettings: { maxOutputTokens: 32000 } } // reasoning models think first; 16k ran out reviewing a 400-line diff
const ctxFor = (s: S) => { const rc = new RequestContext(); rc.set('wt', s.wt); rc.set('city', cityOf(readJob(s.jobId))); return rc }
const Review = z.object({ approve: z.boolean(), issues: z.array(z.string()) })

export const loadJob = createStep({
  id: 'read-job-file', description: 'code: load job (jobs/<id>.json)',
  inputSchema: z.object({ jobId: z.string() }), outputSchema: State,
  execute: async ({ inputData }) => {
    const job = readJob(inputData.jobId)
    job.status = 'running'; writeJob(job); writeBoard()
    return State.parse({ jobId: job.id })
  },
})

const makeWorktree = step('cut-job-branch-from-app', 'code: make worktree (job-<id>-<try> from the app branch)', async ({ inputData }) => {
  const job = readJob(inputData.jobId)
  const t = job.tries + 1, branch = `job/${job.id}-${t}`, wt = join(ROOT, '.worktrees', `job-${job.id}-${t}`)
  if (!existsSync(wt)) git(ROOT, 'worktree', 'add', wt, '-b', branch, APP)
  return { ...inputData, try: t, wt, branch, approve: false, issues: [], passed: false, done: false }
})

// City scope for every plan; onboarding a city adds what to build and the training manifest.
function cityBrief(s: S, job: ReturnType<typeof readJob>) {
  const c = cityOf(job)
  let t = `City: ${c}. Change only cities/${c}/, web/data/${c}/ and shared code (stamped/, web/*.html|js|css, tests/, pyproject.toml, uv.lock); never another city's folders.\n`
  if (!s.onboard) return t
  const mf = join(TRAIN, c, 'manifest.json')
  t += `Onboard city ${c}: write cities/${c}/city.json (name, permit id pattern, kinds of application, source URLs), `
    + `cities/${c}/rules/*.yaml (per kind: ranked topics, each with one past comment as the draft) and cities/${c}/build.py `
    + `(rebuilds the rules from the training snapshot). Use only ~/.stamped/train/${c}/ (round-one.jsonl, manifest.json) as data. `
    + `If cities/seattle/ exists, copy its pattern. Predictions must use only the manifest's topic vocabulary.\n`
  if (existsSync(mf)) t += `Training manifest:\n${readFileSync(mf, 'utf8').slice(0, 6000)}\n`
  return t
}

// GLM sometimes answers with text the JSON parser can't use (it once took "{version}" from a diff); try twice, then fall back.
async function askJson<T>(agent: any, prompt: string, schema: z.ZodType<T>): Promise<T | null> {
  for (let i = 0; i < 2; i++) {
    try { return (await agent.generate(prompt, { ...GEN, structuredOutput: { schema, jsonPromptInjection: true } })).object as T }
    catch (e) { console.warn(`[factory] ${agent.name}: unusable JSON (try ${i + 1}): ${(e as Error).message.slice(0, 200)}`) }
  }
  return null
}

const plan = step('agent-writes-spec', 'agent: plan (job -> short spec + file list)', async ({ inputData, mastra }) => {
  const job = readJob(inputData.jobId)
  const res = await askJson(mastra.getAgent('planner'),
    `Job: ${JSON.stringify(job)}\n${inputData.note ? `Human note: ${inputData.note}\n` : ''}${cityBrief(inputData, job)}Files in worktree:\n${git(inputData.wt, 'ls-files').slice(0, 20000)}`,
    z.object({ spec: z.string(), files: z.array(z.string()) }))
  return { ...inputData, spec: res?.spec ?? job.input, files: res?.files ?? [] }
})

const build = step('agent-writes-code', 'agent: build (implementer writes code with worktree tools)', async ({ inputData, mastra }) => {
  // an agent error (e.g. GLM spent its whole output budget reasoning) is a failed build, not a crashed run: review sees the diff as is
  try {
    await mastra.getAgent('implementer').generate(
      `Spec:\n${inputData.spec}\nFiles to touch: ${inputData.files.join(', ')}`,
      { ...GEN, maxSteps: 40, requestContext: ctxFor(inputData) },
    )
  } catch (e) { console.warn(`[factory] implementer error: ${(e as Error).message.slice(0, 200)}`) }
  return inputData
})

// Staged diff against the app branch, including new files.
const diffOf = (wt: string) => { git(wt, 'add', '-A'); return git(wt, 'diff', '--cached', APP).slice(0, 60000) }

export const review = step('agent-reviews-diff', 'agent: review (reads diff, returns approve + issues)', async ({ inputData, mastra }) => {
  if (inputData.approve) return inputData // already approved: the dountil body runs once regardless
  const diff = diffOf(inputData.wt)
  if (!diff) return { ...inputData, approve: false, issues: ['diff is empty: nothing was written'] }
  const res = await askJson(mastra.getAgent('reviewer'), `Spec:\n${inputData.spec}\n\nDiff:\n${diff}`, Review)
  return { ...inputData, approve: res?.approve ?? false, issues: res?.issues ?? ['reviewer reply was unusable twice; not approved, the gate decides'] }
})

const fix = step('agent-fixes-review-issues', 'agent: fix (fixer addresses review issues)', async ({ inputData, mastra }) => {
  if (inputData.approve) return inputData
  try {
    await mastra.getAgent('fixer').generate(
      `Spec:\n${inputData.spec}\nReview issues:\n- ${inputData.issues.join('\n- ')}`,
      { ...GEN, maxSteps: 40, requestContext: ctxFor(inputData) },
    )
  } catch (e) { console.warn(`[factory] fixer error: ${(e as Error).message.slice(0, 200)}`) }
  return inputData
})
const fixRound = createWorkflow({ id: 'fix-then-review-again', inputSchema: State, outputSchema: State }).then(fix).then(review).commit()

const finish = (s: S, job: ReturnType<typeof readJob>, passed: boolean, parts: string[]) => {
  ledger([job.id, `try ${s.try}`, ...parts])
  job.tries = s.try
  job.status = passed ? 'passed' : 'queued'
  writeJob(job); writeBoard()
  return { ...s, passed }
}

const guard = step('block-forbidden-paths', 'code: guard (commit, then reject diffs touching forbidden paths)', async ({ inputData }) => {
  const wt = inputData.wt
  git(wt, 'add', '-A')
  if (git(wt, 'status', '--porcelain')) git(wt, '-c', 'commit.gpgsign=false', 'commit', '-m', `job ${inputData.jobId} try ${inputData.try}`)
  const city = cityOf(readJob(inputData.jobId))
  const bad = git(wt, 'diff', '--name-only', '--no-renames', `${APP}...HEAD`).split('\n').filter(p => p && !allowedPath(p, city))
  return { ...inputData, approve: bad.length === 0, issues: bad.length ? [`guard: paths outside city ${city} or forbidden: ${bad.join(', ')}`] : inputData.issues }
})

const gate = step('gate-scores-held-out-permits', 'code: gate (stamped-gate run; exit 2 fails hard)', async ({ inputData }) => {
  const s = inputData as S
  if (s.issues[0]?.startsWith('guard:')) return { ...s, passed: false }
  const job = readJob(s.jobId), receipt = await runGate(s.wt, job.id, job.checks, cityOf(job))
  return { ...s, passed: receipt.pass, receipt: `receipts/${job.id}-${receipt.n ?? s.try}.json`, checks: checkLines(receipt.checks) }
})

const mergeOrReject = step('merge-into-app-or-reject', 'code: merge or reject (ledger, job status, board)', async ({ inputData }) => {
  const s = inputData as S, job = readJob(s.jobId)
  if (s.issues[0]?.startsWith('guard:')) return finish(s, job, false, ['guard FAIL', s.issues[0], `rejected, branch ${s.branch}`])
  if (!s.passed) return finish(s, job, false, ['gate FAIL', `receipt ${s.receipt}`, `rejected, branch ${s.branch}`])
  const appWt = appWorktree()
  // only merge what the gate scored: the job branch must already contain the current app tip
  try { git(appWt, 'merge-base', '--is-ancestor', APP, s.branch) } catch { return finish(s, job, false, ['gate PASS', `receipt ${s.receipt}`, `rejected, ${APP} moved since branch; retry`]) }
  git(appWt, '-c', 'commit.gpgsign=false', 'merge', '--no-ff', s.branch, '-m', `merge ${s.branch} (gate PASS)`)
  return finish(s, job, true, ['gate PASS', `receipt ${s.receipt}`, `merged ${git(appWt, 'rev-parse', '--short', 'HEAD')}`])
})

// After a failed try: loop, or after max_tries ask the human (decision inbox).
const decide = step('retry-or-person-decides', 'code: retry, or suspend for a human decision after max tries', async ({ inputData, resumeData, suspend }) => {
  const s = inputData as S
  if (s.passed) return { ...s, done: true }
  const job = readJob(s.jobId)
  if (!resumeData) {
    if (job.tries < job.max_tries) return { ...s, done: false }
    job.status = 'needs-decision'; writeJob(job); writeBoard()
    return await suspend({ question: `${job.id} failed ${job.tries} tries. Retry once more or drop it?`, lastIssues: s.issues, branch: s.branch })
  }
  ledger([job.id, `try ${s.try}`, `human ${resumeData.decision.toUpperCase()}`, resumeData.note ?? ''])
  if (resumeData.decision === 'drop') { job.status = 'rejected'; writeJob(job); writeBoard(); return { ...s, done: true } }
  job.max_tries = job.tries + 1; job.status = 'queued'; writeJob(job); writeBoard()
  return { ...s, done: false, note: resumeData.note ?? '' }
}, {
  suspendSchema: z.object({ question: z.string(), lastIssues: z.array(z.string()), branch: z.string() }),
  resumeSchema: z.object({ decision: z.enum(['retry', 'drop']), note: z.string().optional() }),
})

// One try: worktree -> plan -> build -> review -> (fix -> review) x<=2 -> guard -> gate -> merge/reject -> decide.
export const attempt = createWorkflow({ id: 'build-and-gate-try', inputSchema: State, outputSchema: State })
  .then(makeWorktree).then(plan).then(build).then(review)
  .dountil(fixRound, async ({ inputData, iterationCount }) => inputData.approve || iterationCount >= 2)
  .then(guard).then(gate).then(mergeOrReject).then(decide)
  .commit()
