/** The dependencies, and what is built on them. */
import { createBudget, type Budget } from "./budget.js";
import { createClient, type Client } from "./client.js";
import type { AiDeps, Environment } from "./deps.js";
import { createModels, type Models } from "./models.js";
import { createTooDear } from "./too-dear.js";

export interface Kit extends AiDeps {
  client: Client;
  models: Models;
  budget: Budget;
}

export function createKit(deps: AiDeps, env: Environment = process.env): Kit {
  const client = createClient(deps, env);
  const tooDear = createTooDear(deps);
  return {
    ...deps,
    client,
    models: createModels({ ...deps, tooDear }, client, env),
    budget: createBudget({ ...deps, tooDear }),
  };
}
