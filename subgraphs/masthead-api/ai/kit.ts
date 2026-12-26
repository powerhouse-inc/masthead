/** The dependencies, and what is built on them. */
import { createBudget, type Budget } from "./budget.js";
import { createClient, type Client } from "./client.js";
import type { AiDeps, Environment } from "./deps.js";
import { createLastLists } from "./last-lists.js";
import { createModels, type Models } from "./models.js";
import { setUpAi } from "./tables.js";
import { createTooDear, type TooDear } from "./too-dear.js";

export interface Kit extends AiDeps {
  client: Client;
  models: Models;
  budget: Budget;
  tooDear: TooDear;
}

export function createKit(deps: AiDeps, env: Environment = process.env): Kit {
  const client = createClient(deps, env);
  const tooDear = createTooDear(deps, env);
  const lastLists = createLastLists(deps, env);
  return {
    ...deps,
    client,
    tooDear,
    models: createModels({ ...deps, tooDear, lastLists }, client, env),
    budget: createBudget(deps),
  };
}

/** Once at each start: makes the tables, and says in the log what is wrong. */
export async function startAi(
  deps: AiDeps,
  env: Environment = process.env,
): Promise<Kit> {
  await setUpAi(deps.db);
  const kit = createKit(deps, env);
  await kit.tooDear.announce();
  return kit;
}
