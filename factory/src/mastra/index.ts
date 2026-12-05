import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { DuckDBStore } from '@mastra/duckdb'
import { MastraCompositeStore } from '@mastra/core/storage'
import { Observability, MastraStorageExporter } from '@mastra/observability'
import { planner, implementer, reviewer, fixer } from './agents.ts'
import { addPermitType, improve, onboardCity } from './workflows.ts'

// Registry keys equal workflow ids, else the workflow's Traces tab stays empty.
export const mastra = new Mastra({
  agents: { planner, implementer, reviewer, fixer },
  workflows: { 'add-permit-type': addPermitType, improve, 'onboard-city': onboardCity },
  storage: new MastraCompositeStore({
    id: 'composite-storage',
    default: new LibSQLStore({ id: 'mastra-storage', url: 'file:./mastra.db' }),
    domains: { observability: await new DuckDBStore().getStore('observability') },
  }),
  observability: new Observability({
    configs: { default: { serviceName: 'stamped-factory', exporters: [new MastraStorageExporter()] } },
  }),
})
