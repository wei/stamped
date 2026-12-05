import { createStep, createWorkflow } from '@mastra/core/workflows'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { CheckLine, State, attempt, loadJob } from './steps.ts'
import { ROOT, TRAIN, appWorktree, checkLines, cityOf, ledger, readJob, runGate, writeBoard, writeJob } from './lib.ts'

// `attempt as any` below: 1.87 types a nested workflow's execute as possibly undefined, which dountil rejects.
const untilDone = async ({ inputData }: { inputData: z.infer<typeof State> }) => inputData.done

// Line B: replay a quarter against the live app; open an improve job when the gate fails.
const Q = z.object({
  quarter: z.string(), job: z.string().describe('job whose checks score the live app'),
  proposal: z.string().optional().describe('a proposed change (e.g. a rule update); built by agents and decided by the gate even when the live app passes'),
})
const Scored = Q.extend({ pass: z.boolean(), failing: z.array(z.string()), checks: z.array(CheckLine).default([]) })

const replay = createStep({
  id: 'replay-quarter-of-letters', description: 'code: replay quarter', inputSchema: Q, outputSchema: Q,
  execute: async ({ inputData }) => { console.log(`[improve] replay ${inputData.quarter}`); return inputData },
})
const score = createStep({
  id: 'gate-scores-live-app', description: 'code: score (gate run on the live app worktree)', inputSchema: Q, outputSchema: Scored,
  execute: async ({ inputData }) => {
    const j = readJob(inputData.job), r = await runGate(appWorktree(), j.id, j.checks, cityOf(j))
    ledger([j.id, `live ${inputData.quarter}`, `gate ${r.pass ? 'PASS' : 'FAIL'}`, `receipt receipts/${j.id}-${r.n}.json`])
    writeBoard()
    return { ...inputData, pass: r.pass, failing: (r.checks ?? []).filter(c => !c.pass).map(c => c.id), checks: checkLines(r.checks) }
  },
})
const refreshRates = createStep({
  id: 'refresh-second-letter-rates', description: 'code: refresh rates (stub)', inputSchema: Scored, outputSchema: Scored,
  execute: async ({ inputData }) => { console.log('[improve] refresh rates: stub'); return inputData },
})
const coverage = createStep({
  id: 'report-failing-checks', description: 'code: coverage report', inputSchema: Scored, outputSchema: Scored,
  execute: async ({ inputData }) => { console.log(`[improve] ${inputData.quarter}: ${inputData.pass ? 'all checks pass' : 'failing ' + inputData.failing.join(',')}`); return inputData },
})
const openJob = createStep({
  id: 'open-change-job', description: 'code: write a new improve job file', inputSchema: Scored, outputSchema: z.object({ jobId: z.string() }),
  execute: async ({ inputData }) => {
    const base = readJob(inputData.job), id = `improve-${base.id}-${inputData.quarter}-${Date.now().toString(36)}`, p = inputData.proposal
    writeJob({ id, kind: 'improve', title: p ? `proposed: ${p.slice(0, 80)}` : `fix ${inputData.failing.join(', ')} on ${inputData.quarter}`,
      input: p ? `Proposed change for "${base.title}" (${inputData.quarter}): ${p}` : `Replay of ${inputData.quarter} fails checks ${inputData.failing.join(', ')} for "${base.title}". Fix the app so they pass.`,
      city: base.city, checks: base.checks, failing_cases: inputData.failing, status: 'queued', tries: 0, max_tries: 3 })
    return { jobId: id }
  },
})
const fixLive = createWorkflow({ id: 'agents-build-change', inputSchema: Scored, outputSchema: State })
  .then(openJob).then(loadJob).dountil(attempt as any, untilDone).commit()
const healthy = createStep({
  id: 'no-change-needed', description: 'code: nothing to do', inputSchema: Scored, outputSchema: Scored, execute: async ({ inputData }) => inputData,
})

export const improve = createWorkflow({
  id: 'improve', description: 'Replay a quarter, score the live app; a failing gate or a proposed change opens a job that agents build and the gate decides',
  inputSchema: Q, outputSchema: z.any(),
}).then(replay).then(score).then(refreshRates).then(coverage)
  .branch([[async ({ inputData }) => !inputData.pass || !!inputData.proposal, fixLive], [async ({ inputData }) => inputData.pass && !inputData.proposal, healthy]])
  .commit()

// Line C: onboard a city. Seal its public records, a person confirms the sources, then the same attempt loop.
const CityJob = z.object({ jobId: z.string(), city: z.string(), input: z.string() })
const Sealed = CityJob.extend({
  summary: z.object({ sources: z.any(), counts: z.any(), split: z.any(), topics: z.number() }),
})

const loadCityJob = createStep({
  id: 'read-city-job-file', description: 'code: load job (kind onboard, city id, input = sources/notes)',
  inputSchema: z.object({ jobId: z.string() }), outputSchema: CityJob,
  execute: async ({ inputData }) => {
    const job = readJob(inputData.jobId)
    if (job.kind !== 'onboard' || !job.city) throw new Error(`${job.id}: onboard-city needs kind "onboard" and a city`)
    if (!job.checks?.length) job.checks = ['A1', 'R1', 'S1', 'S0']
    job.status = 'running'; writeJob(job); writeBoard()
    return { jobId: job.id, city: job.city, input: job.input }
  },
})

const seal = createStep({
  id: 'seal-holdout-and-training-data', description: 'code: seal (stamped-seal --city: fetch, split, write holdout + training snapshot + manifest)',
  inputSchema: CityJob, outputSchema: Sealed,
  execute: async ({ inputData }) => {
    const { city } = inputData, override = process.env.STAMPED_SEAL_CMD
    if (!override && !existsSync(join(ROOT, 'seal'))) throw new Error(`seal/ not found in ${ROOT} and STAMPED_SEAL_CMD unset: merge the seal build or set the override`)
    const r = override
      ? spawnSync('sh', ['-c', override], { encoding: 'utf8', env: { ...process.env, STAMPED_CITY: city } })
      : spawnSync('uv', ['run', '--project', join(ROOT, 'seal'), 'stamped-seal', '--city', city], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 })
    if (r.error) throw r.error
    if (r.status !== 0) throw new Error(`seal failed (exit ${r.status}): ${(r.stderr ?? '').slice(-2000)}`)
    const mf = join(TRAIN, city, 'manifest.json')
    if (!existsSync(mf)) throw new Error(`seal wrote no manifest at ${mf}`)
    const m = JSON.parse(readFileSync(mf, 'utf8'))
    // shortcut: manifest key names guessed from CONTRACTS.md prose; align once seal/ lands.
    const vocab = m.topics ?? m.topic_vocabulary ?? m.vocabulary ?? []
    return { ...inputData, summary: { sources: m.sources, counts: m.counts, split: m.split ?? m.date_split, topics: Object.keys(vocab).length } }
  },
})

const confirmSources = createStep({
  id: 'person-confirms-data-sources', description: 'person: confirm sources (approve the sealed manifest or reject the job)',
  inputSchema: Sealed, outputSchema: State,
  suspendSchema: z.object({ question: z.string(), city: z.string(), summary: Sealed.shape.summary }),
  resumeSchema: z.object({ approve: z.boolean(), note: z.string().optional() }),
  execute: async ({ inputData, resumeData, suspend }) => {
    if (!resumeData) return await suspend({ question: `Onboard ${inputData.city} from these sources?`, city: inputData.city, summary: inputData.summary })
    const job = readJob(inputData.jobId)
    ledger([job.id, 'sources', `human ${resumeData.approve ? 'APPROVE' : 'REJECT'}`, resumeData.note ?? ''])
    if (!resumeData.approve) { job.status = 'rejected'; writeJob(job); writeBoard() }
    return State.parse({ jobId: job.id, onboard: true, note: resumeData.note ?? '', done: !resumeData.approve })
  },
})

const buildCity = createWorkflow({ id: 'agents-build-city', inputSchema: State, outputSchema: State })
  .dountil(attempt as any, untilDone).commit()
const rejected = createStep({
  id: 'sources-rejected-stop', description: 'code: sources rejected, job ends', inputSchema: State, outputSchema: State, execute: async ({ inputData }) => inputData,
})

export const onboardCity = createWorkflow({
  id: 'onboard-city', description: 'Job file -> seal -> person confirms sources -> worktree -> agents -> guard -> gate -> merge or reject',
  inputSchema: z.object({ jobId: z.string() }), outputSchema: z.any(),
}).then(loadCityJob).then(seal).then(confirmSources)
  .branch([[async ({ inputData }) => !inputData.done, buildCity], [async ({ inputData }) => inputData.done, rejected]])
  .commit()
