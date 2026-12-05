import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { reviewPanel } from './workflow.ts'

// Port 4112: the factory's Mastra (master) already uses 4111. Runs are stored so the portal can poll them.
export const mastra = new Mastra({
  workflows: { 'review-panel': reviewPanel },
  storage: new LibSQLStore({ id: 'panel-storage', url: 'file:./mastra.db' }),
  server: { port: 4112 },
})
