// pnpm run job <job-id>            start add-permit-type for jobs/<job-id>.json
// pnpm run job <job-id> retry|drop [note]   answer a suspended run's decision (starts a fresh run, resumes at the question)
import { mastra } from './mastra/index.ts'

const [jobId, decision, ...note] = process.argv.slice(2)
if (!jobId) { console.error('usage: pnpm run job <job-id>'); process.exit(1) }
const t0 = Date.now()
const run = await mastra.getWorkflow('add-permit-type').createRun()
let r: any = await run.start({ inputData: { jobId } })
if (r.status === 'suspended' && decision) r = await run.resume({ step: r.suspended[0], resumeData: { decision, note: note.join(' ') } })
console.log(JSON.stringify({ runId: run.runId, status: r.status, result: r.result, suspended: r.suspended, error: r.error?.message ?? r.error, seconds: Math.round((Date.now() - t0) / 1000) }, null, 2))
process.exit(r.status === 'success' ? 0 : 1)
