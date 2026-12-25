/** One teaser for each channel, within its limit, with its own hook. */
import { z } from "zod";
import type { IntegrationModule } from "../../../integrations/types.js";
import { shorten } from "../../../lib/text.js";
import { gapsIn } from "./answers.js";
import { ask } from "./ask.js";
import type { Asker, PostText } from "./deps.js";
import type { Kit } from "./kit.js";
import { hasAddress, linksOf, newLinks } from "./links.js";
import { badInput, unreadable } from "./problems.js";
import type { Again } from "./prompts.js";

const LINK = "{link}";
const IN_BIO = /link in bio/i;
const MOST_CHANNELS = 25;
/** No channel takes more, and cutting nonsense to fit would take long. */
const MOST_CHARACTERS = 10_000;

export interface TeaserChannel {
  id: string;
  module: IntegrationModule;
}

export interface Teaser {
  channelId: string;
  /** With `{link}`, or "link in bio" where a link can't be clicked. */
  text: string;
  gaps: string[];
  /** Addresses in it that the post doesn't have, for a person to check. */
  newLinks: string[];
}

type Content = IntegrationModule["content"];

const isTooLong = (text: string, { maxLength, count }: Content) =>
  maxLength !== undefined && count(text) > maxLength;

/** With the pointer to the full post that belongs on this channel. */
function pointed(text: string, { links }: Content): string {
  const clean = text.trim();
  if (links === "clickable") {
    return clean.includes(LINK) ? clean : `${clean}\n\n${LINK}`;
  }
  const plain = clean.replaceAll(LINK, "link in bio");
  return IN_BIO.test(plain) ? plain : `${plain}\n\nLink in bio.`;
}

/** Within the channel's limit, with its pointer still there. */
function fitted(text: string, content: Content): string {
  const { maxLength, count, links } = content;
  if (maxLength === undefined) return text;
  // Not `fit`: an address that AI wrote may be longer than the limit.
  const cut = shorten(text, maxLength, count);
  if (links === "clickable" || IN_BIO.test(cut)) return cut;
  const end = "\n\nLink in bio.";
  return `${shorten(text, maxLength - count(end), count)}${end}`;
}

function describe({ name, content }: IntegrationModule, number: number) {
  const { maxLength, count, links } = content;
  const limit = maxLength
    ? `up to ${maxLength} characters`
    : "two or three sentences";
  const pointer =
    links === "clickable"
      ? `Write ${LINK} once, where the link to the full post goes${maxLength ? `; it counts as ${count(LINK)} characters` : ""}.`
      : `A link can't be clicked there: say "link in bio" once, and write no address and no ${LINK}.`;
  return `${number}. ${name}: ${limit}. ${pointer}`;
}

/** The teasers in the order of the channels. One that AI left out is missing. */
export async function teasers(
  kit: Kit,
  input: Asker & { post: PostText; channels: TeaserChannel[] },
): Promise<{ teasers: Teaser[]; notes: string[] }> {
  const { post, channels } = input;
  if (channels.length === 0 || channels.length > MOST_CHANNELS) {
    throw badInput(`Choose 1 to ${MOST_CHANNELS} channels for the teasers.`);
  }
  if (post.text.trim() === "") {
    throw badInput("Write the post first. The teasers are made from it.");
  }
  for (const { module } of channels) {
    if (!module.content.roles.includes("TEASER")) {
      throw badInput(
        `${module.name} can't be used for a teaser. Choose other channels.`,
      );
    }
  }

  const given = linksOf(post.title, post.excerpt, post.text);

  /** The first text for each channel, by its number. */
  const byChannel = (list: { channel: number; text: string }[]) => {
    const found = new Map<number, string>();
    for (const { channel, text } of list) {
      const content = channels.at(channel - 1)?.module.content;
      if (channel < 1 || !content || found.has(channel)) continue;
      found.set(channel, pointed(text, content));
    }
    return found;
  };

  const hookOf = (text: string) =>
    text
      .replace(LINK, "")
      .replace(IN_BIO, "")
      .replace(/[\s\p{P}]+/gu, " ");

  /** The numbers of the channels that need another text, and why. */
  function faults(list: Written[]): Map<number, string> {
    const found = byChannel(list);
    const hooks = new Set<string>();
    const wrong = new Map<number, string>();
    for (const [index, { module }] of channels.entries()) {
      const text = found.get(index + 1);
      if (text === undefined) {
        wrong.set(index + 1, "it was missing.");
        continue;
      }
      const { maxLength, count } = module.content;
      const hook = hookOf(text);
      if (hasAddress(text) || newLinks([text], given).length > 0) {
        wrong.set(
          index + 1,
          "it had an address in it. Write no address, not even one from the material.",
        );
      } else if (isTooLong(text, module.content)) {
        wrong.set(
          index + 1,
          `it had ${count(text)} characters, and ${maxLength} is the limit. Stay well below it.`,
        );
      } else if (hooks.has(hook)) {
        wrong.set(
          index + 1,
          "it was the same as another one. Find a new hook.",
        );
      }
      hooks.add(hook);
    }
    return wrong;
  }

  function review({ teasers: list }: { teasers: Written[] }): Again | null {
    const wrong = [...faults(list)];
    if (wrong.length === 0) return null;
    const found = byChannel(list);
    const lines = wrong.map(
      ([number, why]) =>
        `${number}. ${channels[number - 1].module.name}: ${why}`,
    );
    return {
      note: `You were asked this before. Write only these teasers again, with their numbers. What you wrote is in the material.\n${lines.join("\n")}`,
      material: Object.fromEntries(
        wrong.map(([number]) => [`first_${number}`, found.get(number) ?? ""]),
      ),
    };
  }

  const room = channels.reduce(
    (sum, { module }) => sum + Math.min(module.content.maxLength ?? 600, 3_000),
    0,
  );
  const { answer, notes } = await ask(kit, input, {
    rules: [
      "You write teasers that bring people to a post. Each is for one channel and has a hook of its own: another thought from the post, not the same text cut shorter. Write as people do on that channel, in plain text without Markdown.",
      `These are the channels:\n${channels.map(({ module }, index) => describe(module, index + 1)).join("\n")}`,
    ],
    request: "Write one teaser for each channel, for the post in the material.",
    form: '{"teasers": [{"channel": 1, "text": "…"}]}',
    material: { title: post.title, excerpt: post.excerpt, text: post.text },
    maxTokens: 2_500 + channels.length * 50 + Math.ceil(room / 2),
    schema: z.object({ teasers: z.array(Written) }),
    review,
    merge: (first, second) => {
      const wrong = faults(first.teasers);
      const wanted = second.teasers.filter(({ channel }) => wrong.has(channel));
      // Of two for the same channel, the first in the list counts.
      return { teasers: [...wanted, ...first.teasers] };
    },
  });

  const found = byChannel(answer.teasers);
  if (found.size === 0) throw unreadable();
  const made = channels.flatMap(({ id, module }, index) => {
    const text = found.get(index + 1);
    if (text === undefined) return [];
    const final = fitted(text, module.content);
    return [
      {
        channelId: id,
        text: final,
        gaps: gapsIn(final),
        newLinks: newLinks([final], given),
      },
    ];
  });
  return { teasers: made, notes };
}

type Written = z.output<typeof Written>;
const Written = z.object({
  channel: z.coerce.number().int(),
  text: z
    .string()
    .trim()
    .min(1)
    .transform((text) => text.slice(0, MOST_CHARACTERS)),
});
