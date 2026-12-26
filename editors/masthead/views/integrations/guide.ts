/** What a person needs to know before they connect a channel. */
import type { IntegrationModule } from "../../../../integrations/types.js";

export interface Guide {
  intro: string;
  steps: string[];
}

/** The text of a piece, cut where it counts `1. … 2. … 3. …`. */
export function guideOf(description: string | null): Guide {
  const text = description?.trim() ?? "";
  const cuts: { from: number; to: number }[] = [];
  for (const { index, 0: sign } of text.matchAll(
    /(?:^|\s)\d+\. (?=\p{Lu})/gu,
  )) {
    if (Number.parseInt(sign, 10) !== cuts.length + 1) continue;
    cuts.push({ from: index, to: index + sign.length });
  }
  if (cuts.length < 2) return { intro: text, steps: [] };
  return {
    intro: text.slice(0, cuts[0].from).trim(),
    steps: cuts.map(({ to }, index) =>
      text.slice(to, cuts.at(index + 1)?.from).trim(),
    ),
  };
}

export interface Part {
  text: string;
  href?: string;
}

/**
 * An address that leads somewhere: no example, which follows `such as`, and none
 * where something has to be filled in, such as `<your token>`.
 */
const ADDRESS = /(?<!such as )https:\/\/[^\s<>“”"]*[\p{L}\p{N}/](?![^\s]*<)/gu;

/** The text in parts, with its addresses as links. They stay as written. */
export function linked(text: string): Part[] {
  const parts: Part[] = [];
  let from = 0;
  for (const { index, 0: href } of text.matchAll(ADDRESS)) {
    if (!URL.canParse(href)) continue;
    if (index > from) parts.push({ text: text.slice(from, index) });
    parts.push({ text: href, href });
    from = index + href.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

const COST = /\bfree\b|\bpaid\b|\bplans?\b|\bcharges?\b|\$\d/i;
const SHOWN = 3;

/** What it costs always comes among the first. The rest is a press away. */
export function notesOf(notes: readonly string[]): {
  first: string[];
  more: string[];
} {
  if (notes.length <= SHOWN + 1) {
    const first = notes.slice(0, SHOWN);
    return { first, more: notes.slice(SHOWN) };
  }
  // All of the costs, as far as there is room, then what comes first anyway.
  const byCost = [
    ...notes.filter((note) => COST.test(note)),
    ...notes.filter((note) => !COST.test(note)),
  ];
  const first = new Set(byCost.slice(0, SHOWN));
  return {
    first: notes.filter((note) => first.has(note)),
    more: notes.filter((note) => !first.has(note)),
  };
}

const number = new Intl.NumberFormat("en");

const ROLES: Record<IntegrationModule["content"]["roles"][number], string> = {
  MAIN: "the main place",
  TEASER: "teasers",
  COPY: "copies",
  POST: "posts of their own",
};
const LINKS: Record<IntegrationModule["content"]["returnsLink"], string> = {
  always: "always",
  sometimes: "not always. If not, a person is asked for it",
  never: "never. A person is asked for it",
};
const MEDIA = {
  none: "none",
  optional: "if you like",
  required: "always needed",
} as const;

/** What a post for it can be, as pairs of a name and a value. */
export function factsOf({
  content,
  delivery,
}: IntegrationModule): [name: string, value: string][] {
  const { maxLength, maxLengthWithMedia, unit = "characters" } = content;
  const short =
    maxLengthWithMedia !== undefined && maxLengthWithMedia !== maxLength
      ? `, ${number.format(maxLengthWithMedia)} with an image or video`
      : "";
  const isByHand = delivery.kind === "handoff";
  return [
    ["Used for", content.roles.map((role) => ROLES[role]).join(", ")],
    ...(maxLength === undefined
      ? []
      : ([["Length", `${number.format(maxLength)} ${unit}${short}`]] as [
          string,
          string,
        ][])),
    ["Image", MEDIA[content.image.use]],
    ["Video", MEDIA[content.video.use]],
    [
      "Link back",
      isByHand ? "a person brings it back" : LINKS[content.returnsLink],
    ],
  ];
}
