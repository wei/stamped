import { createStep, createWorkflow } from '@mastra/core/workflows'
import { z } from 'zod'
import { State, attempt, loadJob } from './steps.ts'
import { appWorktree, readJob, runGate, writeJob } from './lib.ts'

// `attempt as any` below: 1.87 types a nested workflow's execute as possibly undefined, which dountil rejects.
const untilDone = async ({ inputData }: { inputData: z.infer<typeof State> }) => inputData.done

// Line A: onboard a permit type. Outer retry = attempt loop; human decision after max_tries.
export const addPermitType = createWorkflow({
  id: 'add-permit-type', description: 'Job file -> worktree -> agents -> guard -> gate -> merge or reject',
  inputSchema: z.object({ jobId: z.string() }), outputSchema: State,
}).then(loadJob).dountil(attempt as any, untilDone).commit()

// Line B: replay a quarter against the live app; open an improve job when the gate fails.
const Q = z.object({ quarter: z.string(), job: z.string().describe('job whose checks score the live app') })
const Scored = Q.extend({ pass: z.boolean(), failing: z.array(z.string()) })

const replay = createStep({
  id: 'replay-quarter', description: 'code: replay quarter', inputSchema: Q, outputSchema: Q,
  execute: async ({ inputData }) => { console.log(`[improve] replay ${inputData.quarter}`); return inputData },
})
const score = createStep({
  id: 'score', description: 'code: score (gate run on the live app worktree)', inputSchema: Q, outputSchema: Scored,
  execute: async ({ inputData }) => {
    const r = runGate(appWorktree(), inputData.job, readJob(inputData.job).checks)
    return { ...inputData, pass: r.pass, failing: (r.checks ?? []).filter(c => !c.pass).map(c => c.id) }
  },
})
const refreshRates = createStep({
  id: 'refresh-rates', description: 'code: refresh rates (stub)', inputSchema: Scored, outputSchema: Scored,
  execute: async ({ inputData }) => { console.log('[improve] refresh rates: stub'); return inputData },
})
const coverage = createStep({
  id: 'coverage-report', description: 'code: coverage report', inputSchema: Scored, outputSchema: Scored,
  execute: async ({ inputData }) => { console.log(`[improve] ${inputData.quarter}: ${inputData.pass ? 'all checks pass' : 'failing ' + inputData.failing.join(',')}`); return inputData },
})
const openJob = createStep({
  id: 'open-improve-job', description: 'code: write a new improve job file', inputSchema: Scored, outputSchema: z.object({ jobId: z.string() }),
  execute: async ({ inputData }) => {
    const base = readJob(inputData.job), id = `improve-${base.id}-${inputData.quarter}-${Date.now().toString(36)}`
    writeJob({ id, kind: 'improve', title: `fix ${inputData.failing.join(', ')} on ${inputData.quarter}`,
      input: `Replay of ${inputData.quarter} fails checks ${inputData.failing.join(', ')} for "${base.title}". Fix the app so they pass.`,
      checks: base.checks, failing_cases: inputData.failing, status: 'queued', tries: 0, max_tries: 3 })
    return { jobId: id }
  },
})
const fixLive = createWorkflow({ id: 'improve-build', inputSchema: Scored, outputSchema: State })
  .then(openJob).then(loadJob).dountil(attempt as any, untilDone).commit()
const healthy = createStep({
  id: 'healthy', description: 'code: nothing to do', inputSchema: Scored, outputSchema: Scored, execute: async ({ inputData }) => inputData,
})

export const improve = createWorkflow({
  id: 'improve', description: 'Replay a quarter, score the live app, open and build a fix job if the gate fails',
  inputSchema: Q, outputSchema: z.any(),
}).then(replay).then(score).then(refreshRates).then(coverage)
  .branch([[async ({ inputData }) => !inputData.pass, fixLive], [async ({ inputData }) => inputData.pass, healthy]])
  .commit()
