// pnpm run job <job-id>                                           start the job's workflow (onboard of a city not yet on app -> onboard-city, else add-permit-type)
// pnpm run job resume <run-id> retry|drop|approve|reject [note]   answer a suspended run (run id is printed when it suspends):
//   retry|drop for the decision inbox after max tries, approve|reject for onboard-city's confirm-sources
import { mastra } from './mastra/index.ts'
import { APP, ROOT, cityOf, git, readJob } from './mastra/lib.ts'

const [a, b, decision, ...note] = process.argv.slice(2)
if (!a || (a === 'resume' && !['retry', 'drop', 'approve', 'reject'].includes(decision))) {
  console.error('usage: pnpm run job <job-id> | pnpm run job resume <run-id> retry|drop|approve|reject [note]'); process.exit(1)
}
const t0 = Date.now()
let run: any, r: any
if (a === 'resume') {
  let wf: any, snap: any
  for (const id of ['onboard-city', 'add-permit-type']) {
    wf = mastra.getWorkflow(id as any)
    snap = await wf.getWorkflowRunById(b)
    if (snap) break
  }
  if (!snap) { console.error(`no run ${b} in onboard-city or add-permit-type`); process.exit(1) }
  run = await wf.createRun({ runId: b })
  const resumeData = ['approve', 'reject'].includes(decision)
    ? { approve: decision === 'approve', note: note.join(' ') }
    : { decision, note: note.join(' ') }
  r = await run.resume({ resumeData }) // the one suspended step is found from the snapshot
} else {
  const job = readJob(a), city = cityOf(job)
  const onApp = git(ROOT, 'ls-tree', '--name-only', APP, `cities/${city}`) !== ''
  const id = job.kind === 'onboard' && job.city && !onApp ? 'onboard-city' : 'add-permit-type'
  run = await mastra.getWorkflow(id).createRun()
  r = await run.start({ inputData: { jobId: a } })
}
console.log(JSON.stringify({ runId: run.runId, status: r.status, result: r.result, suspended: r.suspended, ask: r.suspended?.length ? r.steps?.[r.suspended[0][0]]?.suspendPayload : undefined, error: r.error?.message ?? r.error, seconds: Math.round((Date.now() - t0) / 1000) }, null, 2))
process.exit(r.status === 'success' ? 0 : 1)
