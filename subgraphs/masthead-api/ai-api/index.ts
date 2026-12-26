/** The AI calls of the API, and what they need at the start and the end. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { logFailure } from "../errors.js";
import { adminEntries } from "./admin.js";
import { mediaEntries } from "./media.js";
import { aiRuntime } from "./runtime.js";
import { writingEntries } from "./writing.js";

export { stopAiApi } from "./runtime.js";

export const aiEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  ...adminEntries(schema),
  ...writingEntries(schema),
  ...mediaEntries(schema),
];

/** Not waited for: the Switchboard serves other things, too. */
export function startAiApi(subgraph: BaseSubgraph): void {
  aiRuntime(subgraph).catch((error: unknown) =>
    logFailure("AI didn't start", error),
  );
}
