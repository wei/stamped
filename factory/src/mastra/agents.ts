import { Agent } from '@mastra/core/agent'
import { createTool } from '@mastra/core/tools'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { z } from 'zod'
import { FORBIDDEN, cityFolder } from './lib.ts'

const aiand = createOpenAICompatible({ name: 'aiand', baseURL: process.env.AIAND_BASE_URL!, apiKey: process.env.AIAND_API_KEY })
const model = aiand('zai-org/glm-5.3')

// Resolve p inside the job worktree (requestContext 'wt'); throw on anything outside it or forbidden.
function confine(wt: string, p: string): string {
  const root = realpathSync(wt)
  let abs = resolve(root, p)
  // Follow symlinks on the deepest existing ancestor so a link cannot point out of the worktree.
  let probe = abs
  while (!existsSync(probe)) probe = dirname(probe)
  abs = resolve(realpathSync(probe), relative(probe, abs))
  const rel = relative(root, abs)
  if (rel.startsWith('..') || isAbsolute(rel) || FORBIDDEN.test(rel)) throw new Error(`path not allowed: ${p}`)
  return abs
}
const wtOf = (ctx: any): string => {
  const wt = ctx?.requestContext?.get('wt')
  if (!wt) throw new Error('no worktree in request context')
  return wt
}

const listFiles = createTool({
  id: 'listFiles', description: 'List files under a directory of the worktree (recursive, skips .git, .venv, node_modules).',
  inputSchema: z.object({ dir: z.string().default('.') }),
  execute: async ({ dir }, ctx) => {
    const wt = wtOf(ctx), base = confine(wt, dir)
    return (readdirSync(base, { recursive: true }) as string[])
      .filter(f => !/(^|\/)(\.git|\.venv|node_modules|__pycache__)(\/|$)/.test(f))
      .slice(0, 500).join('\n')
  },
})
const readFile = createTool({
  id: 'readFile', description: 'Read a text file in the worktree.',
  inputSchema: z.object({ path: z.string() }),
  execute: async ({ path }, ctx) => readFileSync(confine(wtOf(ctx), path), 'utf8').slice(0, 100_000),
})
const writeFile = createTool({
  id: 'writeFile', description: 'Create or overwrite a text file in the worktree.',
  inputSchema: z.object({ path: z.string(), content: z.string() }),
  execute: async ({ path, content }, ctx) => {
    const abs = confine(wtOf(ctx), path), city = ctx?.requestContext?.get('city')
    const owner = cityFolder(relative(realpathSync(wtOf(ctx)), abs))
    if (owner && owner !== city) throw new Error(`path not allowed: ${path} belongs to city ${owner}, this job is ${city}`)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content)
    return `wrote ${path} (${content.length} chars)`
  },
})
const ALLOW = new Set(['uv', 'pytest', 'python', 'node', 'ls', 'cat'])
const runCommand = createTool({
  id: 'runCommand', description: `Run a command in the worktree root. Allowed: ${[...ALLOW].join(', ')}. No shell.`,
  inputSchema: z.object({ cmd: z.string(), args: z.array(z.string()).default([]) }),
  execute: async ({ cmd, args }, ctx) => {
    const wt = wtOf(ctx)
    if (!ALLOW.has(cmd)) return `command not allowed: ${cmd}`
    // shortcut: path-looking args are confined, but python/node can still open files by code; real sandbox if agents misbehave.
    for (const a of args) if (!a.startsWith('-') && (a.includes('/') || a.includes('..'))) confine(wt, a)
    const r = spawnSync(cmd, args, {
      cwd: wt, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 << 20,
      env: { PATH: process.env.PATH, HOME: process.env.HOME }, // no keys, no holdout path
    })
    return `exit ${r.status}${r.error ? ' ' + r.error.message : ''}\n${(r.stdout ?? '').slice(-6000)}\n${(r.stderr ?? '').slice(-4000)}`
  },
})
const tools = { listFiles, readFile, writeFile, runCommand }

const rules = 'You work only inside the job worktree (paths are relative to its root). Never touch gate/, seal/, factory/, .git or anything about holdout data.'

export const planner = new Agent({
  id: 'planner', name: 'planner', model,
  instructions: `You plan one change to the Stamped app. Given a job and the file list, write a short spec (under 200 words) and the list of files to create or change. ${rules}`,
})
export const implementer = new Agent({
  id: 'implementer', name: 'implementer', model, tools,
  instructions: `You implement a spec in the job worktree using your tools. Write the files, run tests if any exist, then reply with a one-paragraph summary. ${rules}`,
})
export const reviewer = new Agent({
  id: 'reviewer', name: 'reviewer', model,
  instructions: 'You review a diff against its spec. Approve when the diff does what the spec asks and has no obvious bugs. Issues must be concrete and fixable.',
})
export const fixer = new Agent({
  id: 'fixer', name: 'fixer', model, tools,
  instructions: `You fix review issues in the job worktree using your tools, then reply with a one-paragraph summary. ${rules}`,
})
