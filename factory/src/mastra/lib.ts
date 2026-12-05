// Shared plumbing: repo paths, git, ledger, board. No model calls here.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

// Main checkout root, found from any worktree via the shared .git dir. STAMPED_ROOT overrides (smoke tests).
export const ROOT = process.env.STAMPED_ROOT ?? dirname(resolve(import.meta.dirname,
  execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()))
export const APP = process.env.STAMPED_APP_BRANCH ?? 'app'

export const git = (cwd: string, ...args: string[]) =>
  // diffs of rebuilt rules files run to tens of MB; the 1 MB default crashed the review step (ENOBUFS)
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }).trim()

// Where the app branch is checked out (normally .worktrees/app); merges happen there.
export function appWorktree(): string {
  const blocks = git(ROOT, 'worktree', 'list', '--porcelain').split('\n\n')
  const hit = blocks.find(b => b.includes(`branch refs/heads/${APP}\n`) || b.endsWith(`branch refs/heads/${APP}`))
  if (!hit) throw new Error(`no worktree has branch ${APP} checked out`)
  return hit.split('\n')[0].replace('worktree ', '')
}

// Paths agents and job branches may never touch (CONTRACTS.md, Guard).
export const FORBIDDEN = /(^|\/)(gate|seal|factory|\.git)(\/|$)|holdout/i

// City-owned folders: cities/<c>/ and web/data/<c>/. Returns the city a path belongs to, if any.
export const cityFolder = (p: string) => p.match(/^(?:cities|web\/data)\/([^/]+)\//)?.[1]
// What a job for `city` may change (CONTRACTS.md, Cities: its own folders plus shared code).
const SHARED = /^(stamped\/|tests\/|web\/[^/]+\.(html|js|css)$|pyproject\.toml$|uv\.lock$)/
export const allowedPath = (p: string, city: string) => !FORBIDDEN.test(p) && (cityFolder(p) === city || SHARED.test(p))

// Training snapshot root (seal writes it; agents and the app read it).
export const TRAIN = process.env.STAMPED_TRAIN ?? join(homedir(), '.stamped', 'train')

export type Job = {
  id: string; kind: string; title: string; input: string; checks: string[]
  failing_cases: unknown[]; status: string; tries: number; max_tries: number; city?: string
}
export const cityOf = (job: Job) => job.city ?? 'seattle'
const jobPath = (id: string) => join(ROOT, 'jobs', `${id}.json`)
export const readJob = (id: string): Job => JSON.parse(readFileSync(jobPath(id), 'utf8'))
export const writeJob = (job: Job) => writeFileSync(jobPath(job.id), JSON.stringify(job, null, 2) + '\n')

const jst = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' }).format(new Date())
export const ledger = (parts: string[]) => appendFileSync(join(ROOT, 'ledger.md'), `- ${jst()} JST | ${parts.join(' | ')}\n`)

const readJsonDir = (dir: string) => existsSync(dir)
  ? readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')))
  : []

export function writeBoard() {
  const jobs = readJsonDir(join(ROOT, 'jobs')) as Job[]
  const receipts = readJsonDir(join(ROOT, 'receipts'))
  const lp = join(ROOT, 'ledger.md')
  const lines = existsSync(lp) ? readFileSync(lp, 'utf8').split('\n').filter(l => l.startsWith('- ')) : []
  const counters = {
    jobs: jobs.length,
    merged: lines.filter(l => l.includes('| merged ')).length,
    rejected: lines.filter(l => l.includes('| rejected')).length,
    human_decisions: lines.filter(l => l.includes('| human ')).length,
    permit_types_live: jobs.filter(j => j.kind === 'onboard' && j.status === 'passed').length,
    cities_live: new Set(jobs.filter(j => j.kind === 'onboard' && j.status === 'passed').map(cityOf)).size,
  }
  mkdirSync(join(ROOT, 'board'), { recursive: true })
  writeFileSync(join(ROOT, 'board', 'data.json'), JSON.stringify({ jobs, receipts, ledger: lines, counters }, null, 2) + '\n')
}

// Runs the gate (or STAMPED_GATE_CMD verbatim via sh). Returns the receipt; exit 2 means the gate itself is broken.
// Async so a minutes-long gate run doesn't block the event loop (Mastra's run lease warned at 80 s).
function run(cmd: string, args: string[], cwd?: string): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }> {
  return new Promise(res => {
    const p = spawn(cmd, args, { cwd }); let stdout = '', stderr = ''
    p.stdout.on('data', d => stdout += d); p.stderr.on('data', d => stderr += d)
    p.on('error', error => res({ status: null, stdout, stderr, error }))
    p.on('close', status => res({ status, stdout, stderr }))
  })
}

export type Check = { id: string; pass: boolean; summary?: string }
// One line per check, carried in run results so a caller (the app's Update rules panel) can show them.
export const checkLines = (cs: Check[] = []) => cs.map(c => ({ id: c.id, pass: c.pass, summary: c.summary ?? '' }))

export async function runGate(wt: string, jobId: string, checks: string[], city: string) {
  const override = process.env.STAMPED_GATE_CMD
  const r = override
    ? await run('sh', ['-c', override])
    : await run('uv', ['run', '--project', join(ROOT, 'gate'), 'stamped-gate', 'run', '--worktree', wt, '--job', jobId, '--checks', checks.join(','), '--city', city], ROOT)
  writeBoard()  // gate writes a receipt even on fail/broken; show it before any throw
  if (r.error) throw r.error
  if (r.status === 2) throw new Error(`gate broken (exit 2): ${r.stderr.slice(-2000)}`)
  const line = r.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{'))
  if (!line) throw new Error(`gate printed no receipt (exit ${r.status}): ${r.stderr.slice(-2000)}`)
  const receipt = JSON.parse(line)
  return { ...receipt, pass: receipt.pass === true && r.status === 0 } as { pass: boolean; n?: number; checks?: Check[] }
}
