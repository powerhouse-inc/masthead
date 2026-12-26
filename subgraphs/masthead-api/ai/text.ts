/**
 * What AI writes: ideas, drafts, rewrites, remarks and prompts for images.
 * All of it is a suggestion that a person applies or discards.
 */
import { z } from "zod";
import { gapsIn, quoteIn } from "./answers.js";
import { ask, prepare } from "./ask.js";
import type { Asker, PostText } from "./deps.js";
import type { Kit } from "./kit.js";
import { MAX_PROMPT_LENGTH } from "./prices.js";
import { linksOf, newLinks } from "./links.js";
import { badInput, tooLong } from "./problems.js";
import { usualPrice } from "./usual-price.js";

export { teasers } from "./teasers.js";

/** More can't be written again within the time that a call has. */
const MOST_TO_REWRITE = 20_000;
const MOST_INSTRUCTION = 2_000;
const MOST_IDEAS = 10;
const MOST_TITLES = 100;
const MOST_TAGS = 10;
const MOST_REMARKS = 30;

const Words = z.string().trim().min(1);
const Line = Words.max(300);

export interface Idea {
  title: string;
  brief: string;
  /** Addresses in it that neither the theme nor an earlier title has. */
  newLinks: string[];
}

export async function ideas(
  kit: Kit,
  input: Asker & { theme: string; recentTitles: string[]; count: number },
): Promise<{ ideas: Idea[]; notes: string[] }> {
  const { theme, count } = input;
  if (!Number.isInteger(count) || count < 1 || count > MOST_IDEAS) {
    throw badInput(`Ask for 1 to ${MOST_IDEAS} ideas.`);
  }
  const recent = input.recentTitles.slice(0, MOST_TITLES);
  const { answer, notes } = await ask(kit, input, {
    rules: [
      "You suggest posts that this publication could write next. Each has a title of its own, and a brief of two or three sentences: what it is about, its angle, and what the writer has to find out.",
      "Don't repeat a title from the earlier titles, or the same post under another title.",
    ],
    request: `Suggest ${count} ${count === 1 ? "idea" : "ideas"}${theme.trim() ? " on the theme in the material" : ""}.`,
    form: '{"ideas": [{"title": "…", "brief": "…"}]}',
    material: { theme, earlier_titles: recent.join("\n") },
    maxTokens: 2_000 + count * 400,
    schema: z.object({
      ideas: z.array(z.object({ title: Line, brief: Words })).min(1),
    }),
  });
  const known = new Set(recent.map((title) => title.trim().toLowerCase()));
  const given = linksOf(theme, ...recent);
  const found = answer.ideas
    .filter(({ title }) => !known.has(title.toLowerCase()))
    .slice(0, count)
    .map(({ title, brief }) => ({
      title,
      brief,
      newLinks: newLinks([title, brief], given),
    }));
  return { ideas: found, notes };
}

/** Without `#`, empty ones and those that are there already. */
function cleanTags(tags: string[]): string[] {
  const found = new Map<string, string>();
  for (const tag of tags) {
    const clean = tag.replace(/^[#\s]+/, "").trim();
    const name = clean.toLowerCase();
    if (clean && !found.has(name)) found.set(name, clean);
  }
  return [...found.values()].slice(0, MOST_TAGS);
}

export interface Draft extends PostText {
  tags: string[];
  /** What the draft leaves open, such as `number of visitors`. */
  gaps: string[];
  /** Addresses in it that the brief doesn't have, for a person to check. */
  newLinks: string[];
  /** Sentences to show beside the result. */
  notes: string[];
}

export async function draft(
  kit: Kit,
  input: Asker & { brief: string },
): Promise<Draft> {
  if (input.brief.trim() === "") {
    throw badInput("Write a brief first, so that AI knows what to draft.");
  }
  const { answer, notes } = await ask(kit, input, {
    rules: [
      "You draft a post from a brief. The text is Markdown without the title, and up to about 1,000 words unless the brief says otherwise. The excerpt is one or two sentences that make people want to read on. There are up to five tags, each one or two words.",
    ],
    request: "Draft the post that the brief in the material describes.",
    form: '{"title": "…", "text": "…", "excerpt": "…", "tags": ["…"]}',
    material: { brief: input.brief },
    maxTokens: 8_000,
    schema: z.object({
      title: Line,
      text: Words,
      excerpt: z.string().trim().default(""),
      tags: z.array(z.string()).default([]),
    }),
  });
  const { title, text, excerpt, tags } = answer;
  return {
    title,
    text,
    excerpt,
    tags: cleanTags(tags),
    gaps: gapsIn(title, text, excerpt),
    newLinks: newLinks([title, text, excerpt], linksOf(input.brief)),
    notes,
  };
}

export interface Rewritten {
  /** Takes the place of the selection, or of the text if there is none. */
  text: string;
  gaps: string[];
  /**
   * Addresses that neither the text nor the instruction has, and links that
   * lead elsewhere than before, for a person to check.
   */
  newLinks: string[];
  /** Sentences to show beside the result. */
  notes: string[];
}

export async function rewrite(
  kit: Kit,
  input: Asker & { text: string; selection?: string; instruction: string },
): Promise<Rewritten> {
  const instruction = input.instruction.trim();
  const selection = input.selection?.trim() ? input.selection : undefined;
  if (input.text.trim() === "") throw badInput("There is no text to rewrite.");
  if (instruction === "") throw badInput("Say how the text should change.");
  if (
    (selection ?? input.text).length > MOST_TO_REWRITE ||
    instruction.length > MOST_INSTRUCTION
  ) {
    throw tooLong();
  }
  const { answer, notes } = await ask(kit, input, {
    rules: [
      "You rewrite a text as its editor asks. Keep its meaning, its Markdown, its links and {link}, and change nothing that you weren't asked to change. Keep its language, too, unless you are asked for another.",
      ...(selection
        ? [
            "Rewrite the selection only. The whole text is there so that you know what is around it. Answer with what takes the selection's place.",
          ]
        : []),
    ],
    request: `Rewrite the ${selection ? "selection" : "text"} in the material. This is what the editor asks for: ${instruction}`,
    form: '{"text": "…"}',
    material: { text: input.text, selection: selection ?? "" },
    maxTokens: 3_000 + Math.ceil((selection ?? input.text).length / 2),
    schema: z.object({ text: Words }),
  });
  const { text } = answer;
  // The space around a selection belongs to the text, not to its words.
  const around = selection ?? "";
  const before = around.slice(0, around.length - around.trimStart().length);
  const after = around.slice(around.trimEnd().length);
  return {
    text: `${before}${text}${after}`,
    gaps: gapsIn(text),
    newLinks: newLinks([text], linksOf(input.text, instruction)),
    notes,
  };
}

export interface Remark {
  /** Word for word from the text. */
  quote: string;
  remark: string;
}

export async function check(
  kit: Kit,
  input: Asker & { post: PostText },
): Promise<{ remarks: Remark[]; notes: string[] }> {
  const { title, excerpt, text } = input.post;
  if (text.trim() === "") throw badInput("There is no text to check yet.");
  const real = (remarks: Remark[]) =>
    remarks.slice(0, MOST_REMARKS).flatMap(({ quote, remark }) => {
      const found = quoteIn(text, quote);
      return found === null ? [] : [{ quote: found, remark }];
    });
  const { answer, notes } = await ask(kit, input, {
    rules: [
      "You read a post before it is published and make remarks for its author and reviewer: where it breaks the style guide, is unclear, claims something without a source, contradicts itself or has mistakes. Say what is wrong and how to put it right, in a sentence or two. Make up to 15 remarks, the most important ones first, and none for the sake of it.",
      "Each remark is about a quote: a few words from the text, copied exactly.",
    ],
    request: "Check the post in the material.",
    form: '{"remarks": [{"quote": "…", "remark": "…"}]}',
    material: { title, excerpt, text },
    maxTokens: 5_000,
    schema: z.object({
      remarks: z.array(z.object({ quote: z.string(), remark: Words })),
    }),
    review: ({ remarks }) =>
      remarks.length > 0 && real(remarks).length === 0
        ? {
            note: "You were asked this before, and none of your quotes was in the text. Copy each quote from the text, letter by letter.",
          }
        : null,
  });
  return { remarks: real(answer.remarks), notes };
}

const PROMPT_TOKENS = 1_500;

/** What is asked of the model for an image's prompt. */
function promptTask({ title, excerpt, text }: PostText) {
  if (`${title}${text}`.trim() === "") {
    throw badInput("Write the post first, or describe the image yourself.");
  }
  return {
    rules: [
      "You write a prompt for a model that makes images, for a picture to go with a post. Describe one scene in English, in up to 120 words: what is seen, the light, the mood and the style. No words, logos or real people in the picture, and nothing that would pass for a photo of an event that the post reports.",
    ],
    request: "Write the prompt for the post in the material.",
    form: '{"prompt": "…"}',
    material: { title, excerpt, text },
  };
}

/** The most that drafting a prompt for this post can cost, and usually does. */
export async function planImagePrompt(
  kit: Kit,
  { publication, post }: Asker & { post: PostText },
) {
  const { model, maxUsd, messages, optionsFor } = await prepare(
    kit,
    publication,
    promptTask(post),
    PROMPT_TOKENS,
  );
  const usualUsd = await usualPrice(
    kit,
    publication.id,
    "text",
    model,
    optionsFor(messages),
  );
  return { model: model.id, maxUsd, usualUsd };
}

/** A prompt for an image that fits the post. */
export async function imagePrompt(
  kit: Kit,
  input: Asker & { post: PostText; acceptedMaxUsd?: number },
): Promise<{ prompt: string; notes: string[] }> {
  const { answer, notes } = await ask(kit, input, {
    ...promptTask(input.post),
    maxTokens: PROMPT_TOKENS,
    acceptedMaxUsd: input.acceptedMaxUsd,
    schema: z.object({ prompt: Words }),
  });
  return { prompt: answer.prompt.slice(0, MAX_PROMPT_LENGTH), notes };
}
