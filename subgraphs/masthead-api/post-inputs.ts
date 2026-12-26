/**
 * What the operations of a post take, as its document model says. The reactor
 * stores whatever else is in an action without a word, for good.
 */
import type { Action } from "document-model";
import { Kind, parse, type TypeNode } from "graphql";
import { Post } from "../../document-models/post/index.js";

/** The fields of an input, and the name of what each of them takes. */
type Fields = ReadonlyMap<string, string>;

const nameOf = (type: TypeNode): string =>
  type.kind === Kind.NAMED_TYPE ? type.name.value : nameOf(type.type);

/** Every input by its name, and the one of each operation. */
function readModel() {
  const inputs = new Map<string, Fields>();
  const inputOf = new Map<string, string>();
  const { specifications } = Post.documentModel.global;
  for (const { modules } of specifications.slice(-1)) {
    for (const { name, schema } of modules.flatMap((one) => one.operations)) {
      if (!name || !schema) continue;
      for (const definition of parse(schema).definitions) {
        if (definition.kind !== Kind.INPUT_OBJECT_TYPE_DEFINITION) continue;
        // Its own comes first, and then those that it uses.
        if (!inputOf.has(name)) inputOf.set(name, definition.name.value);
        const fields = definition.fields ?? [];
        inputs.set(
          definition.name.value,
          new Map(fields.map((one) => [one.name.value, nameOf(one.type)])),
        );
      }
    }
  }
  return { inputs, inputOf };
}

const { inputs, inputOf } = readModel();

function fits(value: unknown, input: string, isInList = false): boolean {
  // Whether a plain value is right, the reducer finds out.
  if (typeof value !== "object" || value === null) return true;
  if (Array.isArray(value)) {
    return !isInList && value.every((one) => fits(one, input, true));
  }
  const fields = inputs.get(input);
  if (!fields) return false;
  return Object.entries(value).every(([key, inner]) => {
    const type = fields.get(key);
    return type !== undefined && fits(inner, type);
  });
}

/** Whether the action has no field that its operation doesn't take. */
export function hasOnlyItsFields({ type, input }: Action): boolean {
  const own = inputOf.get(type);
  return own !== undefined && fits(input, own);
}
