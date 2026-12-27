/**
 * Sealed copies: what goes to one place, word by word. A copy is made once from
 * the approved post, and from then on everything is made from the copy.
 */
import type { GlobalStateOf } from "document-model";
import { destinationFingerprint } from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { moduleById } from "../../../integrations/registry.js";
import type {
  IntegrationModule,
  PublishInput,
} from "../../../integrations/types.js";
import { cleanLine, cleanText } from "../../../lib/blog/escape.js";
import { imagesIn, renderMarkdown, withCopies } from "../../../lib/markdown.js";
import { publishInput } from "../../../lib/publish-input.js";
import type { Wanted } from "./files.js";
import { imagesFrom, isSeen } from "./images.js";
import {
  keyOf,
  type FileRow,
  type ImageRow,
  type SealedRow,
} from "./ledger.js";

type PostState = GlobalStateOf<typeof Post>;
type PublicationState = GlobalStateOf<typeof Publication>;
export type Media = PostState["media"][number];

/** An image or video that goes with the text. */
export interface CopiedMedia extends Pick<
  Media,
  "kind" | "alt" | "mimeType" | "bytes" | "width" | "height" | "aiGenerated"
> {
  source: string;
  /** Under which it is served. Null until its file was looked at. */
  name: string | null;
}

/** An image in the text, which has to come from Masthead's own address. */
export interface CopiedImage {
  source: string;
  /** The address as a person reads it. */
  shown: string;
  name: string | null;
}

export interface Copy {
  moduleId: string;
  role: PublishInput["role"];
  title: string;
  /** `{link}` is still in the texts. `inputOf` fills it in. */
  text: string;
  html: string;
  markdown: string;
  /**
   * The Markdown that `text` was made from, where a place without formatting
   * gets the post's body. Only if there is a `{link}` in it.
   */
  source?: string;
  excerpt: string;
  tags: string[];
  /** Whether it names the main post's address as the canonical one. */
  isCanonical: boolean;
  media: CopiedMedia[];
  images: CopiedImage[];
  /** Images from other servers have to be copied before that. */
  approvedAt: string;
  /** What a reader sees besides the text. */
  facts: {
    publication: Pick<
      PublicationState,
      "name" | "slug" | "tagline" | "language" | "timezone"
    >;
    /** The article's part of its address on the blog. */
    slug: string | null;
    author: string | null;
  };
}

const LINK = "{link}";

/**
 * Where a copy's own files are, until their real address is filled in: that can
 * change with the Switchboard's, and a sealed copy can't.
 */
const PLACEHOLDER = "https://masthead-media.invalid/";

/** What the place gets, with none of its files looked at yet. */
export function copyOf(
  post: PostState,
  publication: PublicationState,
  channelId: string,
  approvedAt: string,
): Copy {
  const channel = publication.channels.find(({ id }) => id === channelId);
  const module = channel && moduleById(channel.moduleId);
  const place = post.destinations.find((one) => one.channelId === channelId);
  if (!module || !place) throw new Error(`Nothing goes to ${channelId}`);
  const { content } = module;
  const isArticle = content.shape === "article";
  const made = publishInput(post, channelId, module, {
    ...{ link: null, addressOf: ({ ref }) => `ref:${ref}`, deliveryId: "" },
  });
  const { name, slug, tagline, language, timezone } = publication;
  const author = publication.members.find(({ id }) => id === post.author?.id);
  const isFromBody =
    !isArticle && place.text === null && place.role !== "TEASER";
  return {
    moduleId: module.id,
    role: made.role,
    title: cleanLine(made.title),
    text: cleanText(made.text),
    html: cleanText(made.html),
    markdown: cleanText(made.markdown),
    ...(isFromBody &&
      post.body.includes(LINK) && { source: cleanText(post.body) }),
    excerpt: cleanText(made.excerpt),
    tags: made.tags.map(cleanLine),
    isCanonical: place.role === "COPY" && content.canonical,
    media: made.media.map(({ url, width, height, ...file }) => ({
      ...{ ...file, source: url, name: null, alt: cleanText(file.alt) },
      ...{ width: width ?? null, height: height ?? null },
    })),
    images: imagesFrom(post, place, module).map(({ src, shown }) => ({
      ...{ source: `src:${src}`, shown, name: null },
    })),
    approvedAt,
    facts: {
      publication: { name, slug, tagline, language, timezone },
      slug: post.slug ?? null,
      author: author ? cleanLine(author.name) : null,
    },
  };
}

/** A copy as it is kept, under an id of its own. */
export const sealedRow = (
  post: PostState,
  postId: string,
  channelId: string,
  { round, number }: Pick<SealedRow, "round" | "number">,
  copy: Copy,
): SealedRow => ({
  id: crypto.randomUUID(),
  ...{ post_id: postId, channel_id: channelId, round, number },
  content_hash: destinationFingerprint(post, channelId),
  sealed_at: new Date().toISOString(),
  copy: JSON.stringify(copy),
});

/** Whether all its files are there, and its text names no other server's. */
export const isComplete = ({ media, images }: Copy): boolean =>
  [...media, ...images].every(({ name }) => name !== null);

/**
 * The copy with Masthead's own copies of the images in its text, or why that
 * can't be, in words for people. Only an image counts that was there when the
 * text was approved: nobody has seen another one.
 */
export function withImagesOf(
  copy: Copy,
  rows: readonly ImageRow[],
): { copy: Copy; problems: string[] } {
  const problems: string[] = [];
  const images = copy.images.map((image) => {
    const key = keyOf(image.source.slice(4));
    const row = rows.find((one) => one.key === key);
    if (row?.name && isSeen(row, copy.approvedAt)) {
      return { ...image, name: row.name };
    }
    problems.push(
      `Masthead has no copy of the image ${image.shown} that anybody could have approved.`,
    );
    return image;
  });
  if (images.length === 0 || problems.length > 0) return { copy, problems };
  const addresses = new Map(
    images.map(({ source, name }) => [source.slice(4), PLACEHOLDER + name]),
  );
  const { markdown, left } = withCopies(
    copy.markdown,
    (src) => addresses.get(src) ?? src,
  );
  if (left.length > 0) {
    const shown = images
      .filter(({ source }) => left.includes(source.slice(4)))
      .map((image) => image.shown);
    const problem = `An image in the text can't be replaced by its copy: ${shown.join(", ")}. Write it in one line, and take it out of code blocks.`;
    return { copy, problems: [problem] };
  }
  const { html, text } = renderMarkdown(markdown);
  return { copy: { ...copy, images, markdown, html, text }, problems };
}

export interface Filled {
  copy: Copy;
  /** What has to be looked at first. */
  needs: Wanted[];
  /** Why it can't go, in words for people. */
  problems: string[];
}

/**
 * The copy with the names of the post's own files. `since` is when this look
 * began: what couldn't be had before is tried once more.
 */
export function withFiles(
  copy: Copy,
  files: readonly Omit<FileRow, "data">[],
  since: string,
): Filled {
  const needs: Wanted[] = [];
  const problems: string[] = [];
  const media = copy.media.map((one) => {
    if (one.name !== null) return one;
    const file = files
      .filter(({ source }) => source === one.source)
      // The content of a file never changes, and a failure may pass.
      .filter(({ problem, at }) => problem === null || at >= since)
      .toSorted((a, b) => (a.at < b.at ? 1 : -1))
      .at(0);
    if (!file) needs.push({ source: one.source, media: one });
    else if (file.problem !== null) problems.push(file.problem);
    else return { ...one, name: file.name };
    return one;
  });
  // As it was, so that nothing of it is taken for complete.
  const isWhole = needs.length + problems.length === 0;
  return { copy: isWhole ? { ...copy, media } : copy, needs, problems };
}

/** A copy that would go out with a `{link}` in it. Then it doesn't go. */
export class LinkLeft extends Error {
  override name = "LinkLeft";
}

/** A copy that would show an image which isn't Masthead's. It doesn't go. */
export class ForeignImage extends Error {
  override name = "ForeignImage";
}

const IMAGE = /<img\s[^>]*?src="([^"]*)"/g;

/**
 * Whoever runs another server can change its images after the approval. Where a
 * channel leaves images out of the text, its piece takes them out.
 */
function requireOwnImages(
  { html, markdown }: Pick<PublishInput, "html" | "markdown">,
  { content }: IntegrationModule,
  mediaBase: string,
): void {
  if (content.shape !== "article" || content.bodyImages === "left-out") return;
  const shown = [
    ...Array.from(html.matchAll(IMAGE), ([, src]) => src),
    ...imagesIn(markdown).map(({ src }) => src),
  ];
  if (shown.every((src) => src.startsWith(`${mediaBase}/`))) return;
  throw new ForeignImage("There is an image that Masthead has no copy of.");
}

const hasLink = (text: string) => text.includes(LINK);

/** Whether the text needs the main post's link to go out. */
export const takesLink = ({ text, markdown, source = "" }: Copy): boolean =>
  [text, markdown, source].some(hasLink);

type State = Parameters<typeof publishInput>[0];
const EMPTY: State = Post.utils.createDocument().state.global;

/** A post for one place that says nothing but the copy, to put its link in. */
function postOf(copy: Copy, isArticle: boolean): State {
  const { title, excerpt, tags, role, source } = copy;
  const text = isArticle ? copy.markdown : copy.text;
  const place: State["destinations"][number] = {
    ...{ channelId: copy.moduleId, role, delayMinutes: 0, mediaId: null },
    ...{ text: source === undefined ? text : null, withoutMedia: true },
  };
  return {
    ...EMPTY,
    ...{ title, excerpt, tags, body: source ?? "", destinations: [place] },
  };
}

/**
 * A copy as it leaves, with the main post's link and its files' addresses. The
 * text is made anew from what it was made from, as in the preview: both have it
 * from `publishInput`, where no link can change what the text means.
 */
export function inputOf(
  copy: Copy,
  link: string | undefined,
  /** Where the files are served, without a slash at the end. */
  mediaBase: string,
): Omit<PublishInput, "deliveryId"> {
  if (!isComplete(copy)) throw new Error("A copy lacks some of its files");
  const own = (text: string) =>
    text.replaceAll(PLACEHOLDER, () => `${mediaBase}/`);
  const module = moduleById(copy.moduleId);
  let texts: Pick<PublishInput, "text" | "html" | "markdown"> = copy;
  if (module && link !== undefined && takesLink(copy)) {
    const post = postOf(copy, module.content.shape === "article");
    texts = publishInput(post, copy.moduleId, module, {
      ...{ link, addressOf: () => "", deliveryId: "" },
    });
  }
  const input = {
    role: copy.role,
    title: copy.title,
    text: own(cleanText(texts.text)),
    html: own(cleanText(texts.html)),
    markdown: own(cleanText(texts.markdown)),
    excerpt: copy.excerpt,
    tags: copy.tags,
    ...(pointsToMain(copy.role) && link !== undefined && { link }),
    ...(copy.isCanonical && link !== undefined && { canonicalUrl: link }),
    media: copy.media.map(({ source: _, name, width, height, ...rest }) => ({
      ...rest,
      url: `${mediaBase}/${name}`,
      ...(width != null && { width }),
      ...(height != null && { height }),
    })),
  };
  const { title, excerpt, tags, text, html, markdown, media } = input;
  const all = [title, excerpt, ...tags, text, html, markdown];
  if ([...all, ...media.map(({ alt }) => alt)].some(hasLink)) {
    throw new LinkLeft("There is no link to put in place of {link}.");
  }
  if (module) requireOwnImages(input, module, mediaBase);
  return input;
}
