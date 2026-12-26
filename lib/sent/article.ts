/**
 * The whole post as each place gets it, for the preview. Everything here is what
 * its piece sends, by the same functions, or what a person has to paste.
 */
import { tagsOf as devTags } from "../../integrations/dev/tags.js";
import { tagsOf as ghostTags } from "../../integrations/ghost/tags.js";
import { tagsOf as hashnodeTags } from "../../integrations/hashnode/tags.js";
import { TAG_LENGTH, USED_TAGS } from "../../integrations/medium/limits.js";
import { tagsOf as mediumTags } from "../../integrations/medium/tags.js";
import type { PublishInput } from "../../integrations/types.js";
import { countCodePoints } from "../text.js";
import * as buttondown from "./buttondown.js";
import * as mailchimp from "./mailchimp.js";
import { textWithOrigin } from "./wordpress.js";

export type Settings = readonly { key: string; value: string }[];

export interface SentArticle {
  title: string;
  /** Between the title and the text. Null where it stands elsewhere, or nowhere. */
  summary: string | null;
  /** Safe to put in a page: it comes from `renderMarkdown`. */
  html: string;
  tags: readonly string[];
  /** What goes along and isn't part of the page, by what it is there. */
  beside: readonly { name: string; text: string }[];
  /** What was written and doesn't go there. */
  left: readonly ("summary" | "tags")[];
}

type Given = Pick<
  PublishInput,
  | "role"
  | "title"
  | "html"
  | "markdown"
  | "excerpt"
  | "tags"
  | "link"
  | "canonicalUrl"
>;

const original = ({ canonicalUrl }: Given) =>
  canonicalUrl ? [{ name: "Named as the original", text: canonicalUrl }] : [];

const besides = (name: string, text: string) =>
  text.trim() === "" ? [] : [{ name, text }];

/** All of it, one below the other. */
const whole = (input: Given): SentArticle => ({
  title: input.title,
  summary: input.excerpt,
  html: input.html,
  tags: input.tags,
  beside: original(input),
  left: [],
});

const trimmed = (tags: readonly string[]) => [
  ...new Set(tags.map((tag) => tag.trim()).filter(Boolean)),
];

const PLACES: Partial<
  Record<string, (input: Given, settings: Settings) => SentArticle>
> = {
  dev: (input) => ({
    ...whole(input),
    summary: null,
    tags: devTags(input.tags),
    beside: [...besides("In link cards", input.excerpt), ...original(input)],
  }),
  hashnode: (input) => ({
    ...whole(input),
    tags: hashnodeTags(input.tags).map(({ name }) => name),
  }),
  ghost: (input) => ({ ...whole(input), tags: ghostTags(input.tags) }),
  medium: (input) => ({
    ...whole(input),
    summary: null,
    // It takes more than it uses.
    tags: mediumTags(input.tags)
      .slice(0, USED_TAGS)
      .filter((tag) => countCodePoints(tag) <= TAG_LENGTH),
    left: input.excerpt.trim() ? ["summary"] : [],
  }),
  wordpress: (input, settings) => ({
    ...whole(input),
    summary: null,
    // The same key as the connection's "First published" line.
    html: textWithOrigin(
      input,
      !settings.some(
        ({ key, value }) =>
          key === "firstPublishedLine" && /^(?:false|no)$/.test(value),
      ),
    ),
    tags: trimmed(input.tags),
    beside: besides("In lists, as your theme shows it", input.excerpt),
  }),
  // A person pastes these, and is told of no tags.
  substack: (input) => ({
    ...whole(input),
    tags: [],
    left: input.tags.length > 0 ? ["tags"] : [],
  }),
};

export const articleAt = (
  moduleId: string,
  input: Given,
  settings: Settings = [],
): SentArticle => (PLACES[moduleId] ?? whole)(input, settings);

export interface SentEmail {
  subject: string;
  /** Beside the subject in an inbox. */
  preview: string;
  /** On top of the email, or null if only the subject says it. */
  title: string | null;
  html: string;
  /** Where "Read it online" at the end leads. */
  online: string | null;
}

/** Null for a place that sends no email. */
export function emailAt(moduleId: string, input: Given): SentEmail | null {
  if (moduleId === "mailchimp") {
    const { title, html, online } = mailchimp.partsOf(input);
    const inbox = mailchimp.inboxOf(input);
    return { ...inbox, title, html, online: online ?? null };
  }
  if (moduleId === "buttondown") {
    const html = buttondown.htmlOf(buttondown.markdownForEmail(input.markdown));
    return { ...buttondown.inboxOf(input), title: null, html, online: null };
  }
  return null;
}
