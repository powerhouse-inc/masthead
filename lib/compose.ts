/**
 * What one channel gets, and what still stands in the way of sending it. The
 * composer's preview, the checks before a review and the publisher all use
 * this file, so people approve exactly what goes out. It is pure, so the API
 * and the browser app share it.
 */
import type { SourceOf } from "document-model";
import { textAndMedia } from "../document-models/post/fingerprint.js";
import type { PostState } from "../document-models/post/v1/definition.js";
import type { IntegrationModule, MediaRule } from "../integrations/types.js";
import { waitsForLink, type ModuleOf } from "./deliveries.js";
import {
  fixedImages,
  imagesIn,
  inMarkdown,
  renderMarkdown,
} from "./markdown.js";
import { misplacedLink, renderWithLink } from "./markdown-link.js";
import { fillLink } from "./text.js";

type State = SourceOf<typeof PostState>;
type Destination = State["destinations"][number];
type Media = State["media"][number];

export interface Composed {
  title: string;
  /** Plain text. */
  text: string;
  /** The same as `text` for a short place. */
  markdown: string;
  html: string;
  excerpt: string;
  tags: string[];
  media: Media | null;
}

export type ProblemCode =
  | "no-destination"
  | "channel-gone"
  | "channel-off"
  | "channel-disconnected"
  | "role-not-offered"
  | "main-without-link"
  | "no-text"
  | "title-missing"
  | "address-missing"
  | "title-too-long"
  | "title-cut"
  | "title-signs"
  | "summary-too-long"
  | "summary-cut"
  | "tags-left-out"
  | "tags-shortened"
  | "too-long"
  | "link-missing"
  | "link-not-filled"
  | "link-not-clickable"
  | "image-address"
  | "image-copied"
  /** Only the API knows it. */
  | "image-not-copied"
  | "image-left-out"
  | "media-missing"
  | "media-type"
  | "media-size"
  | "media-shape"
  | "media-length"
  | "alt-missing"
  | "alt-too-long"
  | "cover-left-out";

export interface Problem {
  /** Null for a problem of the whole post. */
  channelId: string | null;
  /**
   * A "stop" stands in the way: SUBMIT is refused only by those. A "note" says
   * what a person may not expect, and they may leave it as it is.
   */
  level: "stop" | "note";
  code: ProblemCode;
  message: string;
}

/** A problem of one channel, before its channel is named. */
type Finding = Omit<Problem, "channelId">;

const stop = (code: ProblemCode, message: string): Finding => ({
  level: "stop",
  code,
  message,
});

/** The problems that stand in the way, without the notes. */
export const blocking = (found: readonly Problem[]): Problem[] =>
  found.filter(({ level }) => level === "stop");

/**
 * Whether a channel is on and connected, and its settings. Undefined if it is
 * gone.
 */
export type ChannelOf = (channelId: string) =>
  | {
      enabled: boolean;
      connected: boolean;
      /** It was connected before, and what it had for that has run out. */
      expired?: boolean;
      settings?: readonly { key: string; value: string }[];
    }
  | undefined;

const LINK = "{link}";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

/** A social text takes no formatting, so only its lines are kept. */
const paragraphs = (text: string) =>
  text
    .replace(/[&<>"]/g, (character) => ESCAPES[character])
    .split(/\n{2,}/)
    .filter((part) => part !== "")
    .map((part) => `<p>${part.replaceAll("\n", "<br>\n")}</p>\n`)
    .join("");

function textOf(
  post: State,
  destination: Destination,
  { content }: IntegrationModule,
  url: string | null,
): Pick<Composed, "text" | "markdown" | "html"> {
  const fill = (text: string) => (url === null ? text : fillLink(text, url));
  const own = textAndMedia(post, destination).text;
  const render = () =>
    url === null ? renderMarkdown(own) : renderWithLink(own, url);
  if (content.shape === "article") {
    const markdown = url === null ? own : fillLink(own, inMarkdown(url));
    return { markdown, ...render() };
  }
  let text = fill(own);
  if (destination.text === null) {
    if (destination.role === "TEASER") {
      const link = content.links === "clickable" ? fill(LINK) : "";
      text = [post.title.trim(), link].filter(Boolean).join("\n\n");
    } else {
      text = render().text;
    }
  }
  return { text, markdown: text, html: paragraphs(text) };
}

const nounOf = ({ kind }: Media) => (kind === "IMAGE" ? "image" : "video");

export type Used = Exclude<MediaRule, { use: "none" }>;

function hasShape({ width, height }: Media, { aspectRatio }: Used) {
  if (!aspectRatio) return true;
  if (!width || !height) return false;
  const ratio = width / height;
  return ratio >= aspectRatio.min && ratio <= aspectRatio.max;
}

function hasLength({ kind, seconds }: Media, rule: Used) {
  const { minSeconds, maxSeconds } = rule;
  if (kind !== "VIDEO") return true;
  if (minSeconds === undefined && maxSeconds === undefined) return true;
  if (seconds == null) return false;
  return seconds >= (minSeconds ?? 0) && seconds <= (maxSeconds ?? Infinity);
}

/** `3 to 90 seconds`, or with one end open. */
export const secondsOf = ({ minSeconds, maxSeconds }: Used) => {
  if (maxSeconds === undefined) return `at least ${minSeconds} seconds`;
  if (minSeconds === undefined) return `up to ${maxSeconds} seconds`;
  return `${minSeconds} to ${maxSeconds} seconds`;
};

const TYPE_NAMES: Record<string, string> = {
  "image/webp": "WebP",
  "video/quicktime": "QuickTime",
  "video/webm": "WebM",
};

/** `image/jpeg` as `JPEG`. */
export const typeName = (type: string) =>
  TYPE_NAMES[type] ?? type.slice(type.indexOf("/") + 1).toUpperCase();

const OR = new Intl.ListFormat("en-GB", { type: "disjunction" });

const UNITS = [
  ["MB", 1024 * 1024],
  ["KB", 1024],
] as const;

/**
 * A size such as `3.2 MB`. A file is rounded up and a limit down, so that a
 * file over its limit never reads as equal to it.
 */
export function sizeOf(bytes: number, round: (value: number) => number) {
  const unit = UNITS.find(([, size]) => bytes >= size);
  if (!unit) return `${bytes} bytes`;
  const [name, size] = unit;
  return `${round((bytes * 10) / size) / 10} ${name}`;
}

interface Misfit {
  code: ProblemCode;
  /** What to tell whoever chose the file, or needs one. */
  message: string;
  /** For a cover that is left out: why, and what to do about it. */
  why: string;
  instead: string;
}

const aNoun = (noun: string) => (noun === "video" ? `a ${noun}` : `an ${noun}`);

const inDigits = (value: number) => value.toLocaleString("en-US");

const takesMedia = ({ content }: IntegrationModule) =>
  content.image.use !== "none" || content.video.use !== "none";

/** Why the module can't take this image or video, or null if it can. */
function misfit(media: Media, module: IntegrationModule): Misfit | null {
  const { name, content } = module;
  const noun = nounOf(media);
  const rule = media.kind === "IMAGE" ? content.image : content.video;
  const another = "Choose another one for this channel, or leave it.";
  const unknown = (code: ProblemCode, what: string): Misfit => ({
    code,
    message: `The ${what} of this ${noun} isn’t known, so it can’t be checked for ${name}. Upload it again or choose another.`,
    why: `its ${what} isn’t known, so it can’t be checked`,
    instead: "Upload it again, or leave it.",
  });
  if (rule.use === "none") {
    if (!takesMedia(module)) {
      const why = `${name} takes no images or videos`;
      const message = `${why}. Remove the file chosen for this channel.`;
      return { code: "media-type", message, why, instead: "" };
    }
    const why = `${name} takes no ${noun}s`;
    const other = aNoun(noun === "image" ? "video" : "image");
    return {
      code: "media-type",
      message: `${why}. Choose another file for this channel.`,
      why,
      instead: `Choose ${other} for this channel, or leave it.`,
    };
  }
  if (!rule.types.includes(media.mimeType)) {
    const takes = `${name} takes ${OR.format(rule.types.map(typeName))} ${noun}s`;
    const is = typeName(media.mimeType);
    return {
      code: "media-type",
      message: `${takes}, and this one is ${is}. Convert it or choose another.`,
      why: `it is ${is}, and ${takes}`,
      instead: another,
    };
  }
  if (media.bytes > rule.maxBytes) {
    const size = sizeOf(media.bytes, Math.ceil);
    const takes = `${name} takes ${sizeOf(rule.maxBytes, Math.floor)} at most`;
    return {
      code: "media-size",
      message: `This ${noun} is ${size}. ${takes}. Make it smaller or choose another.`,
      why: `it is ${size}, and ${takes}`,
      instead: "Choose a smaller one for this channel, or leave it.",
    };
  }
  if (!hasShape(media, rule)) {
    if (!media.width || !media.height) return unknown("media-shape", "size");
    const { min, max } = rule.aspectRatio!;
    const why = `${name} takes ${noun}s with a width of ${min} to ${max} times the height`;
    const message = `${why}. Crop this one or choose another.`;
    return { code: "media-shape", message, why, instead: another };
  }
  if (!hasLength(media, rule)) {
    if (media.seconds == null) return unknown("media-length", "length");
    const why = `${name} takes videos of ${secondsOf(rule)}`;
    const message = `${why}. Trim this one or choose another.`;
    return { code: "media-length", message, why, instead: another };
  }
  return null;
}

/** The destination's own choice, else the cover. */
function mediaOf(post: State, destination: Destination): Media | undefined {
  const { mediaId } = textAndMedia(post, destination);
  return post.media.find((media) => media.id === mediaId);
}

function composeFor(
  post: State,
  destination: Destination,
  module: IntegrationModule,
  url: string | null = null,
): Composed {
  const media = mediaOf(post, destination);
  return {
    title: post.title,
    ...textOf(post, destination, module, url),
    excerpt: post.excerpt,
    tags: [...post.tags],
    media: media && !misfit(media, module) ? media : null,
  };
}

/**
 * What the channel gets. `{link}` is still in it, unless the main post's address
 * is given to be put there.
 * Nothing is shortened. Media that the module can't take is left out; if the
 * destination chose it, `problems` says so.
 */
export function compose(
  post: State,
  channelId: string,
  module: IntegrationModule,
  link: string | null = null,
): Composed {
  const destination = post.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (destination === undefined) {
    throw new Error(`The post doesn't go to ${channelId}.`);
  }
  return composeFor(post, destination, module, link);
}

const AS: Record<Destination["role"], string> = {
  MAIN: "as the main place",
  TEASER: "for a teaser",
  COPY: "for a copy",
  POST: "for a post of its own",
};

function mediaProblems(
  post: State,
  destination: Destination,
  module: IntegrationModule,
  sent: Media | null,
): Finding[] {
  const found: Finding[] = [];
  if (sent && sent.alt.trim() === "") {
    const message = `Add alt text that describes the ${nounOf(sent)}.`;
    found.push(stop("alt-missing", message));
  }
  const rule =
    sent && module.content[sent.kind === "IMAGE" ? "image" : "video"];
  const maxAlt = rule && rule.use !== "none" ? rule.maxAlt : undefined;
  const altLength =
    sent && rule && rule.use !== "none" && rule.countAlt
      ? rule.countAlt(sent.alt)
      : (sent?.alt.length ?? 0);
  if (maxAlt !== undefined && altLength > maxAlt) {
    found.push(
      stop(
        "alt-too-long",
        `${module.name} takes alt text of up to ${inDigits(maxAlt)} characters, and this has ${inDigits(altLength)}. Shorten the alt text.`,
      ),
    );
  }
  const { image, video } = module.content;
  const needed = [
    ...(image.use === "required" ? ["image"] : []),
    ...(video.use === "required" ? ["video"] : []),
  ];
  const isMissing =
    needed.length > 0 && !(sent && needed.includes(nounOf(sent)));
  const isChosen = destination.mediaId !== null;
  const file = mediaOf(post, destination);
  const why = file && misfit(file, module);
  // Why the file at hand won't do: said if it was chosen, or is the kind needed.
  if (why && (isChosen || (isMissing && needed.includes(nounOf(file))))) {
    found.push(stop(why.code, why.message));
  } else if (isMissing) {
    const one = aNoun(needed.join(" or "));
    let message = `${module.name} needs ${one}. Set a cover, or choose one for this channel.`;
    if (destination.withoutMedia) {
      const cover = post.media.find(({ id }) => id === post.coverId);
      let other = ", or set a cover and let this channel use it";
      if (cover) {
        const isEnough =
          needed.includes(nounOf(cover)) && !misfit(cover, module);
        other = isEnough ? ", or let it use the cover" : "";
      }
      message = `${module.name} needs ${one}, and this channel is set to go without one. Choose one for this channel${other}.`;
    } else if (isChosen) {
      // A file of the destination's own comes before the cover.
      message = `${module.name} needs ${one}. Choose ${one} for this channel.`;
    }
    found.push(stop("media-missing", message));
  } else if (why && takesMedia(module)) {
    found.push({
      level: "note",
      code: "cover-left-out",
      message: `${module.name} goes out without the ${nounOf(file)}: ${why.why}. ${why.instead}`,
    });
  }
  return found;
}

const CUT = {
  title: {
    tooLong: "title-too-long",
    cut: "title-cut",
    many: "titles",
    one: "title",
  },
  excerpt: {
    tooLong: "summary-too-long",
    cut: "summary-cut",
    many: "summaries",
    one: "summary",
  },
} as const;

/** What a title or summary over a place's limit comes to. */
function overLimit(
  field: keyof typeof CUT,
  value: string,
  destination: Destination,
  { content, name }: IntegrationModule,
  media: Media | null,
): Finding[] {
  const limit = content[field];
  if (!limit || limit.applies?.(destination.role, media?.kind) === false) {
    return [];
  }
  const length = limit.count(value);
  if (length <= limit.max) return [];
  const { tooLong, cut, many, one } = CUT[field];
  const max = `${inDigits(limit.max)} characters`;
  const has = `and this one has ${inDigits(length)}`;
  if (limit.beyond === "refused") {
    const message = `${name} takes ${many} of up to ${max}, ${has}. Shorten the ${one}.`;
    return [stop(tooLong, message)];
  }
  const message =
    limit.beyond === "shortened"
      ? `${name} shortens the ${one} to ${max}, ${has}. Shorten it, if it should arrive whole.`
      : `${name} shows a ${one} of its own in lists for one over ${max}, ${has}. Shorten it, if yours should show.`;
  return [{ level: "note", code: cut, message }];
}

function titleSigns(
  title: string,
  { content, name }: IntegrationModule,
): Finding[] {
  const signs = content.title?.signs?.(title) ?? [];
  if (signs.length === 0) return [];
  const them = signs.length > 1 ? "them" : "it";
  const message = `${name} can’t take ${signs.join(" ")} in a title. Take ${them} out of the title.`;
  return [stop("title-signs", message)];
}

/** The tags that won't arrive, by name. */
function tagProblems(
  tags: string[],
  text: string,
  { content, name }: IntegrationModule,
): Finding[] {
  const rule = content.tags;
  if (!rule || tags.length === 0) return [];
  const lost = rule.lost(tags, text);
  const found: Finding[] = [];
  const leftOut = (
    which: string[],
    why: (it: string, them: string) => string,
  ) => {
    if (which.length === 0) return;
    const many = which.length > 1;
    const these = many ? "these tags" : "this tag";
    const reason = why(many ? "them" : "it", many ? "them" : "it");
    const message = `${name} won’t get ${these}: ${which.join(", ")}. ${reason}`;
    found.push({ level: "note", code: "tags-left-out", message });
  };
  leftOut(
    lost.tooMany,
    () => `It takes up to ${rule.max} tags. Put the ones that matter first.`,
  );
  leftOut(
    lost.tooLong,
    (it) =>
      `A tag there has up to ${rule.maxLength} characters. Shorten ${it}, or leave ${it}.`,
  );
  leftOut(
    lost.noLetters,
    (it) =>
      `A tag there needs letters or digits. Change ${it}, or leave ${it}.`,
  );
  if (lost.shortened.length > 0) {
    found.push({
      level: "note",
      code: "tags-shortened",
      message: `${name} shortens tags to ${rule.maxLength} characters: ${lost.shortened.join(", ")}. Choose shorter ones, or leave it.`,
    });
  }
  return found;
}

/** Short enough to be shown, as a data address may hold a whole file. */
const shortAddress = (address: string) =>
  address.length > 80 ? `${address.slice(0, 80)}…` : address;

/** Also as it is written in a page. */
const hasLink = (address: string) => /\{link\}|%7Blink%7D/i.test(address);

const isHttps = (address: string) =>
  /^https:\/\//i.test(address) && URL.canParse(address);

/** For each post. Each can take 8 MB, and people look at all of them. */
export const MOST_OUTSIDE_IMAGES = 100;

/**
 * What becomes of the images in an article. Those from other servers are copied
 * once the post is in review.
 */
function imageProblems(
  markdown: string,
  { content, name }: IntegrationModule,
): Finding[] {
  if (content.shape !== "article") return [];
  const images = imagesIn(markdown);
  if (images.length === 0) return [];
  const list = (which: typeof images) =>
    which.map((image) => shortAddress(image.shown)).join(", ");
  // Whatever their addresses are, they don't go out.
  if (content.bodyImages === "left-out") {
    const message = `${name} leaves images in the text out of the email and sends their descriptions: ${list(images)}. Write the descriptions so that they are enough.`;
    return [{ level: "note", code: "image-left-out", message }];
  }
  const found = images
    .filter(({ src }) => !isHttps(src) && !hasLink(src))
    .map(({ shown }) =>
      stop(
        "image-address",
        `An image in the text has no https address: ${shortAddress(shown)}. Use one that starts with https://, or take the image out.`,
      ),
    );
  const others = images.filter(({ src }) => isHttps(src));
  for (const { src, shown } of others) {
    if (!fixedImages(markdown).includes(src)) continue;
    const message = `An image in the text can't be replaced by a copy: ${shortAddress(shown)}. Write it in one line, and take it out of code blocks.`;
    found.push(stop("image-address", message));
  }
  if (others.length > MOST_OUTSIDE_IMAGES) {
    const message = `The text has ${others.length} images from other servers, and Masthead copies up to ${MOST_OUTSIDE_IMAGES}. Take some out.`;
    found.push(stop("image-address", message));
  } else if (others.length > 0) {
    const message = `The text has images from other servers: ${list(others)}. Masthead copies each once the post is sent for review, and the copies go out.`;
    found.push({ level: "note", code: "image-copied", message });
  }
  return found;
}

/** A teaser without a text of its own is drafted from the title. */
const isFromTitle = ({ role, text }: Destination) =>
  role === "TEASER" && text === null;

/** The images from other servers in all places together, each once. */
function outsideImagesOf(post: State, moduleOf: ModuleOf): string[][] {
  return post.destinations.map((destination) => {
    const content = moduleOf(destination.channelId)?.content;
    if (content?.shape !== "article" || content.bodyImages === "left-out") {
      return [];
    }
    return imagesIn(textAndMedia(post, destination).text)
      .map(({ src }) => src)
      .filter(isHttps);
  });
}

function tooManyImages(post: State, moduleOf: ModuleOf): Problem[] {
  const places = outsideImagesOf(post, moduleOf);
  const count = new Set(places.flat()).size;
  // One place that has too many alone says so itself.
  const isSaid = places.some((one) => one.length > MOST_OUTSIDE_IMAGES);
  if (count <= MOST_OUTSIDE_IMAGES || isSaid) return [];
  const message = `The texts of this post have ${count} images from other servers together, and Masthead copies up to ${MOST_OUTSIDE_IMAGES} for each post. Take some out.`;
  return [{ channelId: null, ...stop("image-address", message) }];
}

function contentProblems(
  post: State,
  destination: Destination,
  module: IntegrationModule,
  settings: readonly { key: string; value: string }[],
): Finding[] {
  const found: Finding[] = [];
  const add = (code: ProblemCode, message: string) =>
    found.push(stop(code, message));
  const { role } = destination;
  const { content, name } = module;
  const composed = composeFor(post, destination, module);
  const { text, markdown, media, title, excerpt, tags } = composed;
  const isTeaser = role === "TEASER";

  if (!content.roles.includes(role)) {
    add(
      "role-not-offered",
      `${name} can’t be used ${AS[role]}. Choose another role or remove it.`,
    );
  }
  if (text.replaceAll(LINK, "").trim() === "") {
    // Such a teaser is drafted from the title.
    const fromTitle =
      isTeaser && content.shape === "short" && destination.text === null;
    add(
      "no-text",
      fromTitle && post.title.trim() === ""
        ? "Add a title, or write a text for this channel."
        : "No text yet. Write the post, or a text just for this channel.",
    );
  }
  // The post refuses a main place or copy without a title, whatever its shape.
  const needsTitle =
    content.shape === "article" || role === "MAIN" || role === "COPY";
  if (needsTitle && post.title.trim() === "") {
    add("title-missing", "Add a title.");
  }
  // It is part of an article's own address, and no other place uses it.
  if (module.delivery.kind === "blog" && !post.slug) {
    add("address-missing", "Give the post an address.");
  }
  const { maxLengthWithMedia } = content;
  const maxLength = content.maxLengthFor?.(settings) ?? content.maxLength;
  // Counted only against a limit, as a long text takes a while.
  const isLimited = maxLength !== undefined || maxLengthWithMedia !== undefined;
  const counted = content.counts === "markdown" ? markdown : text;
  const length = isLimited ? content.count(counted) : 0;
  if (
    media &&
    maxLengthWithMedia !== undefined &&
    length > maxLengthWithMedia
  ) {
    const noun = nounOf(media);
    const isEnough = maxLength === undefined || length <= maxLength;
    const other = isEnough ? `, or leave the ${noun} out for this channel` : "";
    add(
      "too-long",
      `${name} takes ${inDigits(maxLengthWithMedia)} characters with ${aNoun(noun)}, and this text has ${inDigits(length)}. Shorten the text${other}.`,
    );
  } else if (maxLength !== undefined && length > maxLength) {
    const unit = content.unit ?? "characters";
    const why =
      content.unit === "bytes"
        ? " Most letters take one, ü two and 漢 three."
        : "";
    add(
      "too-long",
      `${name} takes up to ${inDigits(maxLength)} ${unit}, and this text has ${inDigits(length)}.${why} Shorten it.`,
    );
  }
  if (isTeaser && content.links === "clickable" && !markdown.includes(LINK)) {
    add(
      "link-missing",
      "Add {link} to the text, where the main post’s link goes.",
    );
  }
  if (
    isTeaser &&
    content.links === "plain" &&
    destination.text?.includes(LINK)
  ) {
    add(
      "link-not-clickable",
      `A link can’t be clicked on ${name}. Take {link} out of the text and say "link in bio", as is usual there.`,
    );
  }
  // As the post checks it, on the text before it is made plain.
  if (
    (role === "MAIN" || role === "POST") &&
    textAndMedia(post, destination).text.includes(LINK)
  ) {
    add(
      "link-not-filled",
      "There is no link to put in place of {link}. Take {link} out of the text.",
    );
  }
  const isMarkdown = content.shape === "article" || destination.text === null;
  const misplaced =
    isMarkdown && !isFromTitle(destination)
      ? misplacedLink(textAndMedia(post, destination).text)
      : undefined;
  if (misplaced === "reference") {
    add(
      "link-not-filled",
      "{link} can't be the name of a reference or be in its definition, as in [our blog][{link}]. Write the link right there: [our blog]({link}).",
    );
  } else if (misplaced === "image") {
    add(
      "image-address",
      "{link} is the address of a post and not of an image. Give the image its own address, or take it out.",
    );
  }
  // The text is the one thing that a link is filled into.
  for (const [where, words] of [
    ["title", title],
    ["summary", excerpt],
    ["tags", tags.join()],
    [`description of the ${media ? nounOf(media) : "image"}`, media?.alt],
  ] as const) {
    if (words?.includes(LINK)) {
      add(
        "link-not-filled",
        `Nothing is put in place of {link} in the ${where}. Take {link} out of the ${where}.`,
      );
    }
  }
  return [
    ...found,
    ...overLimit("title", title, destination, module, media),
    ...titleSigns(title, module),
    ...overLimit("excerpt", excerpt, destination, module, media),
    ...tagProblems(tags, text, module),
    ...imageProblems(markdown, module),
    ...mediaProblems(post, destination, module, media),
  ];
}

/**
 * All that stands in the way of a review or of sending, and notes beside it, in
 * the order of the destinations. Each message says what to do.
 */
export function problems(
  post: State,
  moduleOf: ModuleOf,
  channelOf: ChannelOf,
  /** Only this channel, for a page that asks with every key. */
  only?: string,
): Problem[] {
  if (post.destinations.length === 0) {
    const message = "Choose where the post goes.";
    return [{ channelId: null, ...stop("no-destination", message) }];
  }
  const needsLink = post.destinations.some((destination) =>
    waitsForLink(destination, moduleOf),
  );
  const whole = only === undefined ? tooManyImages(post, moduleOf) : [];
  const ofPlaces = post.destinations.flatMap((destination) => {
    const { channelId, role } = destination;
    if (only !== undefined && channelId !== only) return [];
    const found: Problem[] = [];
    const add = (code: ProblemCode, message: string) =>
      found.push({ channelId, ...stop(code, message) });
    const channel = channelOf(channelId);
    const module = moduleOf(channelId);
    if (!channel || !module) {
      add(
        "channel-gone",
        "This channel no longer exists. Take it out of the post, or choose another one.",
      );
      return found;
    }
    if (!channel.enabled) {
      add(
        "channel-off",
        "This channel is switched off. Switch it on under Integrations, or take it out of the post.",
      );
    } else if (!channel.connected) {
      add(
        "channel-disconnected",
        !channel.expired
          ? "This channel isn’t connected. Connect it under Integrations, or take it out of the post."
          : module.signIn
            ? "This channel needs a new sign-in. Sign in again under Integrations, or take it out of the post."
            : "This channel has to be connected again. Do that under Integrations, or take it out of the post.",
      );
    }
    if (
      role === "MAIN" &&
      needsLink &&
      module.content.returnsLink === "never"
    ) {
      add(
        "main-without-link",
        `${module.name} gives no link back, so teasers and copies can’t point to it. Choose another main place or remove them.`,
      );
    }
    const settings = channel.settings ?? [];
    for (const problem of contentProblems(
      post,
      destination,
      module,
      settings,
    )) {
      found.push({ channelId, ...problem });
    }
    return found;
  });
  return [...whole, ...ofPlaces];
}
