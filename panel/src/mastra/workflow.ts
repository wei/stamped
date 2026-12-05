// Review panel (chart 3): every applicant reply is checked by its discipline's reviewer, in parallel.
// Marking and the quote check run the app's Python marker (stamped/panel.py), the code the gate scores.
import { createStep, createWorkflow } from '@mastra/core/workflows'
import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { z } from 'zod'

// App root = the git worktree this file sits in.
const APP = process.env.STAMPED_APP ?? execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim()
const PY = process.env.STAMPED_PYTHON ?? join(APP, '.venv', 'bin', 'python')

// Async, so the parallel reviewers really run at once.
const py = (cmd: string, req: object): Promise<any> => new Promise((ok, fail) => {
  const child = execFile(PY, ['-m', 'stamped.panel', cmd], { cwd: APP, maxBuffer: 16 << 20, timeout: 600_000 }, (err, out, errOut) => {
    if (err) return fail(new Error((errOut || err.message).trim().split('\n').pop()))
    try { ok(JSON.parse(out)) } catch (e) { fail(e) }
  })
  child.stdin!.end(JSON.stringify(req))
})
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

const Item = z.object({ id: z.string(), discipline: z.string(), text: z.string(), reply: z.string() })
const PlanHit = z.object({ status: z.string(), quote: z.string().optional(), page: z.number().optional() })
const Input = z.object({
  city: z.string(),
  mode: z.enum(['live', 'recorded']),
  items: z.array(Item),
  // from the browser: the plan-set text check per correction, and a hash of each page's text for the previous and newest versions
  plan: z.object({ results: z.record(z.string(), PlanHit), prev: z.array(z.string()), cur: z.array(z.string()) }),
})
type In = z.infer<typeof Input>
const Mark = z.object({ status: z.string(), quote: z.string(), verified: z.boolean().optional(), reviewer: z.string().optional(), note: z.string().optional() })
const Marks = z.record(z.string(), Mark)
const Groups = z.object({ groups: z.record(z.string(), z.array(z.string())) })
const Branch = z.object({ marks: Marks, skipped: z.boolean() })

const REVIEWERS = ['Zoning', 'Drainage', 'Structural', 'Energy', 'Tree', 'Addressing', 'Geotech', 'Other'] // fixcheck.yaml reviewers
const slug = (s: string) => s.toLowerCase()

const sort = createStep({
  id: 'sort-by-discipline', description: 'code: send each correction to its discipline reviewer',
  inputSchema: Input, outputSchema: Groups,
  execute: async ({ inputData }) => py('route', { city: inputData.city, items: inputData.items }),
})

const reviewer = (name: string) => createStep({
  id: `review-${slug(name)}`, description: `AI: ${name} reviewer marks its corrections answered, weak or missing`,
  inputSchema: Groups, outputSchema: Branch,
  execute: async ({ inputData, getInitData }) => {
    const init = getInitData<In>(), ids = new Set(inputData.groups[name] ?? [])
    const items = init.items.filter(i => ids.has(i.id))
    if (!items.length) return { marks: {}, skipped: true }
    if (init.mode === 'recorded') await pause(700 + Math.random() * 1200) // a recorded run still shows each reviewer working
    const { marks } = await py('mark', { city: init.city, mode: init.mode, items })
    for (const m of Object.values<any>(marks)) m.reviewer = name
    return { marks, skipped: false }
  },
})

const requiredText = createStep({
  id: 'required-text-on-plan', description: 'code: the plan set has the text each correction asks for',
  inputSchema: Groups, outputSchema: Branch,
  execute: async ({ getInitData }) => {
    const { plan } = getInitData<In>(), marks: Record<string, any> = {}
    for (const [id, r] of Object.entries(plan.results)) if (r.status === 'pass') marks[id] = { status: 'answered', quote: r.quote ?? '', verified: true, note: `found on page ${r.page}` }
    return { marks, skipped: !Object.keys(plan.results).length }
  },
})

const citedSheet = createStep({
  id: 'cited-sheet-changed', description: 'code: a sheet a reply points to really changed in the new plan version',
  inputSchema: Groups, outputSchema: Branch,
  execute: async ({ getInitData }) => {
    const { items, plan } = getInitData<In>(), marks: Record<string, any> = {}
    if (!plan.prev.length || !plan.cur.length) return { marks, skipped: true }
    for (const i of items) {
      // shortcut: sheet N is read as page N of the PDF; true for the demo plan set, map sheet labels if a city numbers differently
      const same = [...i.reply.matchAll(/\bsheets?\s+(\d+)/gi)].map(m => Number(m[1]))
        .filter(n => plan.prev[n - 1] && plan.prev[n - 1] === plan.cur[n - 1])
      if (same.length) marks[i.id] = { status: 'weak', quote: '', note: `sheet ${[...new Set(same)].join(', ')} did not change in the new plan set` }
    }
    return { marks, skipped: false }
  },
})

const branches = [...REVIEWERS.map(reviewer), requiredText, citedSheet]
const Parallel = z.object(Object.fromEntries(branches.map(b => [b.id, Branch])))

const merge = createStep({
  id: 'merge-marks', description: 'code: one mark per correction (reply mark, plan-set text, unchanged sheets)',
  inputSchema: Parallel, outputSchema: z.object({ replies: Marks, plan: Marks }),
  execute: async ({ inputData }) => {
    const replies: Record<string, any> = {}
    for (const r of REVIEWERS) Object.assign(replies, inputData[`review-${slug(r)}`].marks)
    // a reply that leans on a sheet that did not change is weak, whatever it says
    for (const [id, m] of Object.entries<any>(inputData['cited-sheet-changed'].marks))
      if (replies[id]?.status === 'answered') replies[id] = { ...replies[id], status: 'weak', note: m.note }
    return { replies, plan: inputData['required-text-on-plan'].marks }
  },
})

const verify = createStep({
  id: 'verify-quotes', description: 'code: every answered quote must be in the reply word for word, else weak',
  inputSchema: z.object({ replies: Marks, plan: Marks }), outputSchema: z.object({ replies: Marks, plan: Marks }),
  execute: async ({ inputData, getInitData }) => {
    const { items } = getInitData<In>()
    const { marks } = await py('verify', { items, marks: inputData.replies })
    return { replies: marks, plan: inputData.plan }
  },
})

const decide = createStep({
  id: 'decide', description: 'code: approve automatically when every correction is answered and verified, else the city reviewer reads the rest',
  inputSchema: z.object({ replies: Marks, plan: Marks }),
  outputSchema: z.object({ replies: Marks, plan: Marks, addressed: z.array(z.string()), open: z.array(z.string()), autoApprove: z.boolean() }),
  execute: async ({ inputData, getInitData }) => {
    const { items } = getInitData<In>()
    const ok = (id: string) => (inputData.replies[id]?.status === 'answered' && inputData.replies[id]?.verified === true) || !!inputData.plan[id]
    const addressed = items.filter(i => ok(i.id)).map(i => i.id), open = items.filter(i => !ok(i.id)).map(i => i.id)
    return { ...inputData, addressed, open, autoApprove: open.length === 0 }
  },
})

export const reviewPanel = createWorkflow({
  id: 'review-panel', description: 'Applicant replies -> 8 discipline reviewers and 2 plan checks in parallel -> merge -> verify quotes -> approve or send to the city reviewer',
  inputSchema: Input, outputSchema: decide.outputSchema,
}).then(sort).parallel(branches).then(merge).then(verify).then(decide).commit()
