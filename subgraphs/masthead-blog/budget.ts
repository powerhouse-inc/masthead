/**
 * What one request may ask for. It is anonymous, and aliases and fragments let
 * a short query ask for the same many times, all held in memory, in the process
 * that also runs the scheduler. The Switchboard sets no limit of its own.
 */
import {
  GraphQLError,
  Kind,
  type FieldNode,
  type GraphQLResolveInfo,
  type SelectionSetNode,
} from "graphql";

/** Fields of this subgraph. */
const FIELDS = 10;
/** Articles, counted as asked for. */
const ARTICLES = 50;
/** Bytes of the articles' values, each as often as it is sent. */
const BYTES = 5_000_000;
/** How often an answer may have the same field, such as under aliases. */
const TWICE = 2;

export const tooMuch = (message: string) =>
  new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

interface Spent {
  fields: number;
  articles: number;
  bytes: number;
}

/** The request's context is one object for all its fields. */
const budgets = new WeakMap<object, Spent>();

function spentBy(request: object): Spent {
  let spent = budgets.get(request);
  if (!spent) {
    spent = { fields: 0, articles: 0, bytes: 0 };
    budgets.set(request, spent);
  }
  return spent;
}

/**
 * How often the answer of a field has each field below it, by its path in the
 * schema, such as `items.title`. Refuses more than `TWICE`.
 */
function selected(info: GraphQLResolveInfo): Map<string, number> {
  const times = new Map<string, number>();

  const walk = (sets: readonly SelectionSetNode[], path: string) => {
    /** The fields by their name in the answer: the same one is merged. */
    const fields = new Map<string, FieldNode[]>();
    const spread = new Set<string>();
    const gather = (set: SelectionSetNode) => {
      for (const node of set.selections) {
        if (node.kind === Kind.FIELD) {
          const key = node.alias?.value ?? node.name.value;
          const same = fields.get(key);
          if (same) same.push(node);
          else fields.set(key, [node]);
        } else if (node.kind === Kind.INLINE_FRAGMENT) {
          gather(node.selectionSet);
        } else if (!spread.has(node.name.value)) {
          spread.add(node.name.value);
          gather(info.fragments[node.name.value].selectionSet);
        }
      }
    };
    sets.forEach(gather);

    for (const nodes of fields.values()) {
      const at = `${path}${nodes[0].name.value}`;
      const count = (times.get(at) ?? 0) + 1;
      if (count > TWICE) {
        throw tooMuch("Ask for the same field at most twice.");
      }
      times.set(at, count);
      walk(
        nodes.flatMap((node) => node.selectionSet ?? []),
        `${at}.`,
      );
    }
  };

  walk(
    info.fieldNodes.flatMap((node) => node.selectionSet ?? []),
    "",
  );
  return times;
}

/**
 * Takes a field, and the articles it asks for, from the request's budget. To be
 * called before any work, and without waiting in between.
 */
export function spend(request: object, info: GraphQLResolveInfo, articles = 0) {
  const spent = spentBy(request);
  spent.fields += 1;
  if (spent.fields > FIELDS) {
    throw tooMuch(
      `One request can ask for at most ${FIELDS} things. Send several requests.`,
    );
  }
  const times = selected(info);
  if (spent.articles + articles > ARTICLES) {
    throw tooMuch(
      `One request gives at most ${ARTICLES} articles, and \`first\` counts in full. Ask for fewer, or send several requests.`,
    );
  }
  spent.articles += articles;

  return {
    /**
     * Counts what is about to be sent of some articles. `under` is where they
     * are in the answer, such as `items.`.
     */
    send(found: readonly object[], under = "") {
      let bytes = 0;
      for (const article of found) {
        for (const [name, value] of Object.entries(article)) {
          const count = times.get(`${under}${name}`);
          if (count) {
            bytes += count * Buffer.byteLength(JSON.stringify(value));
          }
        }
      }
      if (spent.bytes + bytes > BYTES) {
        throw tooMuch(
          "These articles are too long to send at once. Ask for fewer of them, or for fewer of their fields.",
        );
      }
      spent.bytes += bytes;
    },
  };
}

/** Refuses an argument that nothing real is as long as, before any work. */
export function short(
  name: string,
  value: string | null | undefined,
  most: number,
) {
  if (typeof value === "string" && value.length > most) {
    throw tooMuch(`\`${name}\` is longer than ${most} characters.`);
  }
}
