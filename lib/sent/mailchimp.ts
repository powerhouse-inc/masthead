/**
 * The email that Mailchimp sends, for the piece and for its preview. So it is
 * pure, and imports nothing of a server.
 */
import { PREVIEW_LENGTH } from "../../integrations/mailchimp/limits.js";
import type { PublishInput } from "../../integrations/types.js";
import { oneLine, shorten } from "../text.js";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};
const escape = (text: string) =>
  text.replace(/[&<>"]/g, (character) => ESCAPES[character]);

/**
 * Mailchimp replaces `*|NAME|*` by something else, wherever it stands. What
 * people wrote gets an invisible space there, so that it is sent as it is.
 */
export const withoutMergeTags = (text: string): string =>
  text.replaceAll("*|", "*\u200b|");

/** With everything in it: styles, and what loads something by itself. */
const LOADS =
  /<(style|script|video|audio|svg|iframe|object)\b[^]*?<\/\1\s*>|<(?:link|source|embed)\b[^>]*>/gi;
const TAG = /<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const ATTRIBUTE = /\s(background|style)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * Nothing from elsewhere: a picture becomes its description, and a style that
 * names an address goes.
 */
const withoutPictures = (html: string) =>
  html.replace(LOADS, "").replace(TAG, (tag) => {
    if (/^<img\b/i.test(tag)) {
      const [, , double, single = ""] =
        /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag) ?? [];
      const alt = (double || single).replace(/[<>]/g, (sign) => ESCAPES[sign]);
      return alt ? `<em>${alt}</em>` : "";
    }
    return tag.replace(ATTRIBUTE, (attribute, name: string, value: string) =>
      name.toLowerCase() === "style" && !/url|image|[&\\]/i.test(value)
        ? attribute
        : "",
    );
  });

/**
 * From https://mailchimp.com/help/edit-your-emails-subject-preview-text-from-name-or-from-email-address/,
 * read on 2026-12-25. Without it, the preview text isn't in the email.
 */
const PREVIEW = `<!--*|IF:MC_PREVIEW_TEXT|*-->
<!--[if !gte mso 9]><!----><span class="mcnPreviewText" style="display:none; font-size:0px; line-height:0px; max-height:0px; max-width:0px; opacity:0; overflow:hidden; visibility:hidden; mso-hide:all;">*|MC_PREVIEW_TEXT|*</span><!--<![endif]-->
<!--*|END:IF|*-->`;

/** Mailchimp writes these into the tags, as mail programs want it. */
const STYLE = `body { margin: 0; padding: 0; background: #ffffff; }
.text { font-family: Georgia, serif; font-size: 17px; line-height: 1.6; color: #1a1a1a; text-align: left; }
h1 { font-size: 30px; line-height: 1.2; margin: 0 0 24px; }
h2, h3 { line-height: 1.3; margin: 32px 0 12px; }
p, ul, ol { margin: 0 0 18px; }
a { color: #1a4fd6; }
blockquote { margin: 0 0 18px; padding-left: 16px; border-left: 3px solid #cccccc; }
pre { white-space: pre-wrap; font-size: 14px; }
td, th { padding: 4px 8px; }`;

/** One line of at most `max` characters, cut at a word. */
export const shortLine = (text: string, max: number): string =>
  shorten(oneLine(text), max, ({ length }) => length);

/** What stands in people's inboxes, before they open it. */
export const inboxOf = ({
  title,
  excerpt,
}: Pick<PublishInput, "title" | "excerpt">) => ({
  subject: withoutMergeTags(oneLine(title)),
  preview: withoutMergeTags(shortLine(excerpt, PREVIEW_LENGTH)),
});

/** What the email holds, in this order, with the cover below the title. */
export const partsOf = ({
  title,
  html,
  link,
  canonicalUrl,
}: Pick<PublishInput, "title" | "html" | "link" | "canonicalUrl">) => ({
  title: withoutMergeTags(title.trim()),
  html: withoutMergeTags(withoutPictures(html)),
  /** Where "Read it online" leads. */
  online: canonicalUrl ?? link,
});

/** The email, as HTML that mail programs can show and as plain text. */
export function emailOf(
  input: Pick<
    PublishInput,
    "title" | "html" | "text" | "link" | "canonicalUrl"
  >,
  cover: { url: string; alt: string } | undefined,
): { html: string; plain_text: string } {
  const { title, html, online } = partsOf(input);
  const picture =
    cover &&
    `<p><img src="${escape(cover.url)}" alt="${escape(cover.alt)}" width="600" style="display:block; width:100%; max-width:600px; height:auto; border:0;"></p>`;
  const written = [
    `<h1>${escape(title)}</h1>`,
    picture,
    html,
    online && `<p><a href="${escape(online)}">Read it online</a></p>`,
  ];
  return {
    html: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>*|MC:SUBJECT|*</title>
<style type="text/css">
${STYLE}
</style>
</head>
<body>
${PREVIEW}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:24px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:600px;"><tr><td class="text">
${withoutMergeTags(written.filter(Boolean).join("\n"))}
</td></tr></table>
</td></tr></table>
</body>
</html>`,
    // Mailchimp adds its footer to the HTML, and here it wants the same said.
    plain_text: [
      title,
      withoutMergeTags(input.text),
      online && `Read it online: ${withoutMergeTags(online)}`,
      "Unsubscribe: *|UNSUB|*\n*|LIST:ADDRESSLINE|*",
    ]
      .filter(Boolean)
      .join("\n\n"),
  };
}
