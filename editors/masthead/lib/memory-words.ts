/** Texts for the pretended AI, made from what it is given. */
import type { IntegrationModule } from "../../../integrations/types.js";
import { shorten } from "../../../lib/text.js";
import type { AiDraft, PostText, Remark } from "./newsroom.js";

const sentencesIn = (text: string) =>
  text.match(/[^.!?\n]+(?:[.!?]+|(?=\n)|$)\s*/g)?.filter((one) => one.trim()) ??
  [];
const capital = (text: string) =>
  text.slice(0, 1).toUpperCase() + text.slice(1);
const longest = (some: readonly string[]) =>
  some.toSorted((one, other) => other.length - one.length).at(0) ?? "";

/** The longest thought of a brief, without what comes after its first comma. */
function headlineOf(brief: string): string {
  const line = longest(sentencesIn(brief)).split(/[,:;]/)[0];
  return capital(line.trim().replace(/[.!?]+$/, "")).slice(0, 90);
}

export function draftFrom(brief: string): Omit<AiDraft, "notes"> {
  const title = headlineOf(brief) || "Something worth writing about";
  const text = `Most people find out when it is already too late, and then it costs them an evening. It doesn’t have to.

## What to look for

Start with what you can see. Hold it to the light, move it slowly, and stop as soon as something catches. In the workshop, [number of cases] of ten were solved at this point.

## What to do

1. Take everything off that comes off without force.
2. Clean it, and look again. Dirt looks a lot like damage.
3. Put it right with the smallest tool that works.

## When to stop

If it bends where it shouldn’t, leave it. Bring it along on a Tuesday, and we look at it together.`;
  const words = brief.toLowerCase().match(/\p{L}{5,}/gu) ?? [];
  return {
    ...{ title, text, tags: [...new Set(["repair", ...words])].slice(0, 3) },
    excerpt: `${title}: what to look for, what you need, and when to stop.`,
    ...{ gaps: ["number of cases"], newLinks: [] },
  };
}

const PLAIN: [RegExp, string][] = [
  [/\bhowever\b/gi, "but"],
  [/\bapproximately\b/gi, "about"],
  [/\bin order to\b/gi, "to"],
  [/\butili[sz]e\b/gi, "use"],
  [/\bbecause of the fact that\b/gi, "because"],
];

/** `text` in the place of what was marked, with the space around it. */
export function rewritten(text: string, instruction: string): string {
  const before = /^\s*/.exec(text)?.[0] ?? "";
  const after = text.trim() === "" ? "" : (/\s*$/.exec(text)?.[0] ?? "");
  const own = text.trim();
  if (/short/i.test(instruction)) {
    const paragraphs = own.split(/\n{2,}/).map((part) => {
      const all = sentencesIn(part);
      return all
        .slice(0, Math.max(1, Math.ceil(all.length / 2)))
        .join("")
        .trim();
    });
    const short = paragraphs.join("\n\n");
    return before + (short === own ? shortened(own) : short) + after;
  }
  const plain = PLAIN.reduce((so, [long, word]) => so.replace(long, word), own);
  if (plain !== own) return before + plain + after;
  const lead = /live/i.test(instruction)
    ? "Here is the thing: "
    : "Put simply, ";
  return before + lead + own.slice(0, 1).toLowerCase() + own.slice(1) + after;
}
const shortened = (sentence: string) => {
  const [first] = sentence.split(/, | because | which /);
  return first === sentence ? sentence : `${first.replace(/[.!?]+$/, "")}.`;
};

/** Another thought of the post for each channel, within what it takes. */
export function teaserFor(
  { title, text }: PostText,
  { content }: IntegrationModule,
  number: number,
): string {
  const { links, maxLength, count } = content;
  const thoughts = [
    title,
    ...sentencesIn(text.replace(/^#+ .*$/gm, "")),
  ].filter((one) => one.trim().length > 20);
  const hook = (thoughts[number % thoughts.length] ?? title).trim();
  const end = links === "clickable" ? "{link}" : "Link in bio.";
  const room = maxLength === undefined ? 600 : maxLength - count(`\n\n${end}`);
  return `${shorten(hook, room, count)}\n\n${end}`;
}

export function remarksOn(text: string): Remark[] {
  const all = sentencesIn(text).map((one) => one.trim());
  const found = all.flatMap((quote): Remark[] => {
    if (/^(#|\||\d+\.$)/.test(quote)) return [];
    if (/\b(very|really|just|simply|obviously)\b/i.test(quote)) {
      const [word] = /\b(very|really|just|simply|obviously)\b/i.exec(quote)!;
      return [{ quote, remark: `Leave “${word}” out. It says the same.` }];
    }
    if (quote.split(/\s+/).length > 22) {
      return [
        {
          quote,
          remark:
            "This is a long sentence. Make two of it, so that the second thought gets its own.",
        },
      ];
    }
    if (/\b(nobody|everybody|always|never)\b/i.test(quote)) {
      return [
        {
          quote,
          remark: "This claims a lot. Say who told you, or for whom it holds.",
        },
      ];
    }
    return [];
  });
  const first = all.find((quote) => quote.length > 20);
  if (found.length > 0 || first === undefined) return found.slice(0, 6);
  return [
    {
      quote: first,
      remark:
        "The style guide wants the point first. Begin with what the reader can do.",
    },
  ];
}

export const promptFor = ({ title }: PostText): string =>
  `A still life for a post called “${title}”. One clear object on a workbench, seen from slightly above, in soft daylight from the left. Flat colors, plenty of empty space on one side. No people, no writing in the picture.`;
