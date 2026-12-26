/** What a preview can't show, or what nobody would expect, in sentences. */
import type {
  IntegrationModule,
  PublishInput,
} from "../../integrations/types.js";
import { imagesIn } from "../markdown.js";
import { articleAt } from "./article.js";
import { namesToldBy } from "./marks.js";

const AND = new Intl.ListFormat("en-GB", { type: "conjunction" });

const LEFT = { summary: "the summary", tags: "the tags" };

export function notesFor(
  { id, name, content }: IntegrationModule,
  input: PublishInput,
): string[] {
  const { media, markdown, text } = input;
  const notes: string[] = [];
  const byAi = media.find(({ aiGenerated }) => aiGenerated);
  const noun = byAi?.kind === "VIDEO" ? "video" : "image";
  if (byAi && !content.marksAi) {
    notes.push(`${name} doesn’t show that the ${noun} was made with AI.`);
  }
  if (id === "webhook") {
    notes.push(
      byAi
        ? `The other side decides how it looks. It is told that the ${noun} was made with AI.`
        : "The other side decides how it looks.",
    );
  }
  const names = content.shape === "short" ? namesToldBy(id, text) : [];
  if (names.length > 0) {
    const are =
      names.length > 1 ? "there are such accounts" : "there is such an account";
    notes.push(
      `${name} tells ${AND.format(names)} about this post, if ${are}.`,
    );
  }
  if (content.shape === "article") {
    const { left } = articleAt(id, input);
    if (left.length > 0) {
      const what = AND.format(left.map((one) => LEFT[one]));
      notes.push(`${name} doesn’t get ${what}.`);
    }
    const isLeftOut = content.bodyImages === "left-out";
    if (isLeftOut && imagesIn(markdown).length > 0) {
      notes.push(
        "Images in the text are left out of the email. Their descriptions are sent, in italics.",
      );
    }
  }
  if (id === "mailchimp") {
    notes.push(
      "Mailchimp adds its footer, with your postal address and the link to unsubscribe.",
    );
  }
  if (id === "buttondown" && /["']|--|\.{3}/.test(text)) {
    notes.push(
      "Buttondown writes straight quotes, -- and ... as typographic ones.",
    );
  }
  return notes;
}
