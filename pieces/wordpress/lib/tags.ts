import { Unclear } from "../../shared/errors.js";
import { checkAnswer } from "../../shared/http.js";
import { type Connection, WORDPRESS } from "./api.js";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#039": "'",
};

/** WordPress gives names as HTML. */
const nameOf = (html: string) =>
  html
    .replace(/&(amp|lt|gt|quot|#039);/g, (_, name: string) => ENTITIES[name])
    .toLowerCase();

interface Term {
  id?: unknown;
  name?: unknown;
}

/** The id of the tag with this name, which is created if it is missing. */
async function idOf(api: Connection, tag: string): Promise<number> {
  const found = await api("GET", {
    route: "wp/v2/tags",
    query: { search: tag, per_page: "100" },
  });
  checkAnswer(found, WORDPRESS);
  const terms = Array.isArray(found.json) ? (found.json as Term[]) : [];
  const match = terms.find(
    ({ name }) =>
      typeof name === "string" && nameOf(name) === tag.toLowerCase(),
  );
  if (typeof match?.id === "number") return match.id;

  const made = await api("POST", { route: "wp/v2/tags", json: { name: tag } });
  const { code, data } = (made.json ?? {}) as {
    code?: unknown;
    data?: { term_id?: unknown };
  };
  if (code === "term_exists" && typeof data?.term_id === "number") {
    return data.term_id;
  }
  checkAnswer(made, WORDPRESS);
  const id = (made.json as Term | null)?.id;
  if (typeof id !== "number") {
    throw new Unclear("WordPress's answer about a tag can't be read.");
  }
  return id;
}

/** One after the other, so the same tag isn't created twice. */
export async function tagIds(
  api: Connection,
  tags: string[],
): Promise<number[]> {
  const ids: number[] = [];
  for (const tag of tags) {
    if (tag.trim()) ids.push(await idOf(api, tag.trim()));
  }
  return [...new Set(ids)];
}
