/** Whether the Switchboard has AI, as far as its settings say. */
import { serverBudgetFrom } from "../ai/budget.js";
import type { Environment } from "../ai/deps.js";
import { serviceFrom } from "../ai/service.js";
import { MASTER_KEY } from "./problems.js";
import { hasMasterKey } from "./secrets.js";

export function aiFeatures(env: Environment = process.env) {
  const aiMissing: string[] = [];
  let ai = false;
  try {
    const { isOpenRouter } = serviceFrom(env);
    const name = isOpenRouter ? "OPENROUTER_API_KEY" : "MASTHEAD_AI_API_KEY";
    ai = Boolean(env[name]?.trim());
    if (!ai) {
      aiMissing.push(
        isOpenRouter
          ? `Set ${name}, or let an admin of each publication add a key of its own.`
          : `Set ${name}, the key for the service at MASTHEAD_AI_BASE_URL.`,
      );
    }
    if (isOpenRouter && !hasMasterKey(env)) {
      aiMissing.push(
        `Set ${MASTER_KEY}, so that a publication can save a key of its own.`,
      );
    }
  } catch {
    aiMissing.push(
      "Correct MASTHEAD_AI_BASE_URL, which isn't an address that can be used.",
    );
  }
  try {
    serverBudgetFrom(env);
  } catch (error) {
    ai = false;
    aiMissing.push((error as Error).message);
  }
  return { ai, aiMissing };
}
