/**
 * What the operations of a document take, as its document model says.
 */
import type { Action } from "document-model";
import { Kind, parse, type TypeNode } from "graphql";
import { Post } from "../../document-models/post/index.js";

interface Field {
  /** An input, an enum or a scalar, by its name. */
  type: string;
  isList: boolean;
}

function fieldOf(type: TypeNode, isList = false): Field {
  if (type.kind === Kind.NAMED_TYPE) return { type: type.name.value, isList };
  return fieldOf(type.type, isList || type.kind === Kind.LIST_TYPE);
}

interface Model {
  documentModel: {
    global: {
      specifications: {
        modules: {
          operations: { name: string | null; schema: string | null }[];
        }[];
      }[];
    };
  };
}

/** Every input by its name, with its fields, and the one of each operation. */
export function inputsOf({ documentModel }: Model) {
  const inputs = new Map<string, ReadonlyMap<string, Field>>();
  const inputOf = new Map<string, string>();
  const { specifications } = documentModel.global;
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
          new Map(fields.map((one) => [one.name.value, fieldOf(one.type)])),
        );
      }
    }
  }
  return { inputs, inputOf };
}

const { inputs, inputOf } = inputsOf(Post);

function fits(value: unknown, input: string, isInList = false): boolean {
  // Whether a plain value is right, the reducer finds out.
  if (typeof value !== "object" || value === null) return true;
  if (Array.isArray(value)) {
    return !isInList && value.every((one) => fits(one, input, true));
  }
  const fields = inputs.get(input);
  if (!fields) return false;
  return Object.entries(value).every(([key, inner]) => {
    const field = fields.get(key);
    return field !== undefined && fits(inner, field.type);
  });
}

/**
 * Whether the action has no field that its operation doesn't take. The reactor
 * stores whatever else is in an action without a word, for good.
 */
export function hasOnlyItsFields({ type, input }: Action): boolean {
  const own = inputOf.get(type);
  return own !== undefined && fits(input, own);
}
