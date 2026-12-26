/**
 * What a platform got from the real piece, in the words of a preview: the title,
 * the text as people will read it, its tags and its card. It undoes what each
 * platform undoes, such as the escapes of Discord, by itself: it knows nothing
 * of `lib/sent`, so the two can be compared.
 */
import markdownit from "markdown-it";
import type { PublishInput } from "../../../integrations/types.js";
import type { Received } from "../../../pieces/shared/testing.js";

export interface AsRead {
  title?: string;
  summary?: string;
  text: string;
  /** Hashtags in a short text, or the tags of an article. */
  tags?: string[];
  /** Links in a short text, where the piece marks them. */
  links?: string[];
  subject?: string;
  inbox?: string;
  card?: { title: string; text: string } | null;
  /** What else it was told, and shows elsewhere. */
  beside?: string[];
  alts: string[];
  saysAi: boolean;
}

/** The file that a platform got, and whether it was told what it shows. */
export interface SentFile {
  kind: "IMAGE" | "VIDEO";
  isDescribed: boolean;
}

/** In the forms in which a request can hold a text. */
const formsOf = (text: string) => {
  const json = JSON.stringify(text).slice(1, -1);
  const html = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
  const url = new URLSearchParams({ text }).toString().slice("text=".length);
  return [text, json, html, JSON.stringify(html).slice(1, -1), url];
};

/**
 * Looks through all that was sent, whatever its form: the file itself, or its
 * address for a platform that loads it from there.
 */
export function fileIn(
  all: readonly Received[],
  { media }: PublishInput,
  files: Record<string, Buffer>,
): SentFile | null {
  const file = media.at(0);
  if (!file) return null;
  const address = encodeURIComponent(file.mimeType);
  const isSent = all.some(
    ({ body, path }) =>
      body.includes(files[file.mimeType]) ||
      body.includes(address) ||
      body.includes(encodeURIComponent(address)) ||
      path.includes(address),
  );
  const isDescribed = all.some(({ body, path }) =>
    formsOf(file.alt).some(
      (form) => body.includes(form) || path.includes(form),
    ),
  );
  return isSent ? { kind: file.kind, isDescribed } : null;
}

type Json = Record<string, unknown>;
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const jsonOf = ({ body }: Received) => JSON.parse(body.toString()) as Json;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#x27": "'",
  "#39": "'",
  "#91": "[",
};

/** The text of HTML, and the alt texts of its images. */
export function readHtml(html: string): { text: string; alts: string[] } {
  const unescape = (text: string) =>
    text.replace(
      /&(#x[\da-f]+|#\d+|[a-z]+);/gi,
      (entity, name: string) =>
        ENTITIES[name] ??
        (name.startsWith("#")
          ? String.fromCodePoint(
              name[1] === "x"
                ? Number.parseInt(name.slice(2), 16)
                : Number(name.slice(1)),
            )
          : entity),
    );
  const alts = [...html.matchAll(/<img\b[^>]*\balt="([^"]*)"/g)].map(
    ([, alt]) => unescape(alt),
  );
  const text = html
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<(style|title)\b[^]*?<\/\1>/g, "")
    .replace(/<(?:"[^"]*"|'[^']*'|[^'">])*>/g, "");
  return { text: unescape(text), alts };
}

/**
 * As a platform reads Markdown: HTML in it is HTML. Which bare addresses become
 * links differs from one to the next, so that isn't compared.
 */
const platform = markdownit({ html: true });

/** `escaped` of Discord, undone as its client does it. */
const fromDiscord = (content: string) =>
  content
    .replace(/(?<!\\)<(https?:\/\/[^\s<>]+)>/g, "$1")
    .replace(/\\([\\*_~`|[\]<>#\-+.])/g, "$1");

/** LinkedIn's "little" text, undone. */
function fromLittle(commentary: string) {
  const tags: string[] = [];
  const plain = (text: string) => text.replace(/\\(.)/gs, "$1");
  const text = commentary.replace(
    /\{hashtag\|\\#\|((?:\\.|[^}\\])*)\}|\\(.)/gs,
    (_, tag?: string, sign?: string) => {
      if (tag === undefined) return sign ?? "";
      tags.push(`#${plain(tag)}`);
      return `#${plain(tag)}`;
    },
  );
  return { text, tags };
}

const names = (tags: unknown) =>
  ((tags as { name: string }[] | undefined) ?? []).map(({ name }) => name);

const filled = (values: unknown[]) =>
  values.filter(
    (value) => typeof value === "string" && value.trim() !== "",
  ) as string[];

async function formOf({ body, headers }: Received) {
  return new Response(new Uint8Array(body), {
    headers: { "content-type": headers["content-type"] ?? "" },
  }).formData();
}

type Reader = (
  posts: Received[],
  all: Received[],
  input: PublishInput,
) => AsRead | Promise<AsRead>;

const READERS: Record<string, Reader> = {
  x([post]) {
    const { text, made_with_ai } = jsonOf(post);
    return { text: String(text), alts: [], saysAi: made_with_ai === true };
  },
  mastodon: ([post]) => ({
    text: String(jsonOf(post).status),
    alts: [],
    saysAi: false,
  }),
  bluesky([post]) {
    const { record } = jsonOf(post) as { record: Json };
    const text = String(record.text);
    const bytes = Buffer.from(text);
    const facets = (record.facets ?? []) as {
      index: { byteStart: number; byteEnd: number };
      features: { $type: string }[];
    }[];
    const marked = (type: string) =>
      facets
        .filter(({ features }) => features[0].$type.endsWith(type))
        .map(({ index }) =>
          bytes.subarray(index.byteStart, index.byteEnd).toString(),
        );
    const card = (record.embed as { external?: Json } | undefined)?.external;
    return {
      text,
      links: marked("#link"),
      tags: marked("#tag"),
      card: card
        ? { title: String(card.title), text: String(card.description) }
        : null,
      alts: [],
      saysAi: false,
    };
  },
  linkedin([post]) {
    const { commentary, content } = jsonOf(post) as {
      commentary: string;
      content?: { article?: { title: string; description?: string } };
    };
    const card = content?.article;
    return {
      ...fromLittle(commentary),
      card: card ? { title: card.title, text: card.description ?? "" } : null,
      alts: [],
      saysAi: false,
    };
  },
  async telegram([post]) {
    const isJson = post.headers["content-type"]?.includes("json");
    const text = isJson
      ? jsonOf(post).text
      : (await formOf(post)).get("caption");
    const preview = isJson && jsonOf(post).link_preview_options;
    return {
      // A form writes line breaks as two signs.
      text: (text as string).replaceAll("\r\n", "\n"),
      card: preview ? { title: "", text: "" } : null,
      alts: [],
      saysAi: false,
    };
  },
  async discord([post]) {
    const isJson = post.headers["content-type"]?.includes("json");
    const message = isJson
      ? jsonOf(post)
      : (JSON.parse(
          (await formOf(post)).get("payload_json") as string,
        ) as Json);
    return {
      text: fromDiscord(String(message.content)),
      alts: [],
      saysAi: false,
    };
  },
  slack([post]) {
    const isJson = post.headers["content-type"]?.includes("json");
    const blocks = (
      isJson
        ? jsonOf(post).blocks
        : JSON.parse(new URLSearchParams(post.body.toString()).get("blocks")!)
    ) as { elements: { elements: Json[] }[] }[];
    const parts = blocks[0].elements[0].elements;
    return {
      text: parts.map((part) => String(part.url ?? part.text)).join(""),
      links: parts.flatMap(({ type, url }) =>
        type === "link" ? [String(url)] : [],
      ),
      alts: [],
      saysAi: false,
    };
  },
  webhook([post]) {
    const sent = jsonOf(post) as unknown as PublishInput;
    return {
      title: sent.title,
      summary: sent.excerpt,
      ...readHtml(sent.html),
      tags: sent.tags,
      beside: filled([sent.canonicalUrl]),
      saysAi: sent.media.some(({ aiGenerated }) => aiGenerated),
    };
  },
  ghost([post]) {
    const { posts } = jsonOf(post) as { posts: Json[] };
    const [sent] = posts;
    return {
      title: String(sent.title),
      summary: textOf(sent.custom_excerpt),
      ...readHtml(String(sent.html)),
      tags: names(sent.tags),
      beside: filled([sent.canonical_url]),
      saysAi: false,
    };
  },
  hashnode([post]) {
    const { variables } = jsonOf(post) as { variables: { input: Json } };
    const sent = variables.input;
    return {
      title: String(sent.title),
      summary: textOf(sent.subtitle),
      ...readHtml(platform.render(String(sent.contentMarkdown))),
      tags: names(sent.tags),
      beside: filled([sent.originalArticleURL]),
      saysAi: false,
    };
  },
  medium([post]) {
    const sent = jsonOf(post);
    const [, title, rest] = /^<h1>([^]*?)<\/h1>([^]*)$/.exec(
      String(sent.content),
    )!;
    return {
      title: readHtml(title).text,
      ...readHtml(rest.replace(/^\n<figure>[^]*?<\/figure>/, "")),
      // Medium uses three, and none that is longer than 25.
      tags: ((sent.tags ?? []) as string[])
        .slice(0, 3)
        .filter((tag) => Array.from(tag).length <= 25),
      beside: filled([sent.canonicalUrl]),
      saysAi: false,
    };
  },
  dev([post]) {
    const { article } = jsonOf(post) as { article: Json };
    const markdown = String(article.body_markdown).replace(
      /\{% (?:end)?raw %\}/g,
      "",
    );
    return {
      title: String(article.title),
      ...readHtml(platform.render(markdown)),
      tags: article.tags as string[],
      beside: filled([article.description, article.canonical_url]),
      saysAi: false,
    };
  },
  wordpress([post], all) {
    const sent = jsonOf(post);
    const tags = all
      .filter(
        ({ method, path }) => method === "POST" && /\/wp\/v2\/tags/.test(path),
      )
      .map((request) => String(jsonOf(request).name));
    return {
      title: readHtml(String(sent.title)).text,
      ...readHtml(String(sent.content)),
      tags,
      beside: filled([readHtml(textOf(sent.excerpt)).text]),
      saysAi: false,
    };
  },
  mailchimp([campaign, content], _, { media }) {
    const { settings } = jsonOf(campaign) as { settings: Json };
    const [, inner] =
      /<td class="text">([^]*?)<\/td><\/tr><\/table>\n<\/td>/.exec(
        String(jsonOf(content).html),
      )!;
    const [, title, rest] = /^\n?<h1>([^]*?)<\/h1>([^]*)$/.exec(inner)!;
    const { text, alts } = readHtml(rest);
    return {
      subject: String(settings.subject_line),
      inbox: String(settings.preview_text),
      title: readHtml(title).text,
      text,
      // The first is the cover, which the app shows by itself.
      alts: alts.slice(media.length),
      saysAi: false,
    };
  },
  buttondown([post], _, { media }) {
    const sent = jsonOf(post);
    const markdown = String(sent.body)
      .replaceAll("{% templatetag openvariable %}", "{{")
      .replaceAll("{% templatetag openblock %}", "{%")
      .replaceAll("{% templatetag opencomment %}", "{#");
    const { text, alts } = readHtml(platform.render(markdown));
    return {
      subject: String(sent.subject),
      inbox: String(sent.description),
      text,
      alts: alts.slice(media.length),
      saysAi: false,
    };
  },
};

export const readAt = (
  moduleId: string,
  posts: Received[],
  all: Received[],
  input: PublishInput,
) => READERS[moduleId](posts, all, input);
