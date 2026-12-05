// pnpm run job <job-id>                             start add-permit-type for jobs/<job-id>.json
// pnpm run job resume <run-id> retry|drop [note]    answer the decision inbox of a suspended run (run id is printed when it suspends)
import { mastra } from './mastra/index.ts'

const [a, b, decision, ...note] = process.argv.slice(2)
if (!a || (a === 'resume' && !['retry', 'drop'].includes(decision))) {
  console.error('usage: pnpm run job <job-id> | pnpm run job resume <run-id> retry|drop [note]'); process.exit(1)
}
const t0 = Date.now()
const wf = mastra.getWorkflow('add-permit-type')
let run: any, r: any
if (a === 'resume') {
  run = await wf.createRun({ runId: b })
  const snap: any = await (wf as any).getWorkflowRunById?.(b)
  const steps = snap?.snapshot?.suspendedPaths ? Object.keys(snap.snapshot.suspendedPaths) : undefined
  r = await run.resume({ ...(steps?.length ? { step: steps[0] } : {}), resumeData: { decision, note: note.join(' ') } })
} else {
  run = await wf.createRun()
  r = await run.start({ inputData: { jobId: a } })
}
console.log(JSON.stringify({ runId: run.runId, status: r.status, result: r.result, suspended: r.suspended, error: r.error?.message ?? r.error, seconds: Math.round((Date.now() - t0) / 1000) }, null, 2))
process.exit(r.status === 'success' ? 0 : 1)
