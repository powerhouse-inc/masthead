/**
 * Every integration module. Adding one changes no other file of the app. Only
 * descriptions are listed here, so the browser can load it.
 */
import { blog } from "./blog/module.js";
import { substack } from "./substack/module.js";
import type { IntegrationModule } from "./types.js";

export const modules: readonly IntegrationModule[] = [blog, substack];

export function moduleById(id: string): IntegrationModule | undefined {
  return modules.find((module) => module.id === id);
}
