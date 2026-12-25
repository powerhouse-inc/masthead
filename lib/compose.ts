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
import { renderMarkdown } from "./markdown.js";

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
  | "too-long"
  | "link-missing"
  | "link-not-filled"
  | "media-missing"
  | "media-type"
  | "media-size"
  | "media-shape"
  | "media-length"
  | "alt-missing";

export interface Problem {
  /** Null for a problem of the whole post. */
  channelId: string | null;
  code: ProblemCode;
  message: string;
}

/** Whether a channel is on and connected. Undefined if it is gone. */
export type ChannelOf = (
  channelId: string,
) => { enabled: boolean; connected: boolean } | undefined;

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
): Pick<Composed, "text" | "markdown" | "html"> {
  const source = textAndMedia(post, destination).text;
  if (content.shape === "article") {
    return { markdown: source, ...renderMarkdown(source) };
  }
  let text = source;
  if (destination.text === null) {
    if (destination.role === "TEASER") {
      const link = content.links === "clickable" ? LINK : "";
      text = [post.title.trim(), link].filter(Boolean).join("\n\n");
    } else {
      text = renderMarkdown(source).text;
    }
  }
  return { text, markdown: text, html: paragraphs(text) };
}

const nounOf = ({ kind }: Media) => (kind === "IMAGE" ? "image" : "video");

type Used = Exclude<MediaRule, { use: "none" }>;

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
const secondsOf = ({ minSeconds, maxSeconds }: Used) => {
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
const typeName = (type: string) =>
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
function sizeOf(bytes: number, round: (value: number) => number) {
  const unit = UNITS.find(([, size]) => bytes >= size);
  if (!unit) return `${bytes} bytes`;
  const [name, size] = unit;
  return `${round((bytes * 10) / size) / 10} ${name}`;
}

/** Why the module can't take this image or video, or null if it can. */
function misfit(
  media: Media,
  { name, content }: IntegrationModule,
): Pick<Problem, "code" | "message"> | null {
  const noun = nounOf(media);
  const rule = media.kind === "IMAGE" ? content.image : content.video;
  const unknown = (what: string) =>
    `The ${what} of this ${noun} isn't known, so it can't be checked for ${name}. Upload it again or choose another.`;
  if (rule.use === "none") {
    return {
      code: "media-type",
      message: `${name} takes no ${noun}s. Choose another file for this channel.`,
    };
  }
  if (!rule.types.includes(media.mimeType)) {
    const types = OR.format(rule.types.map(typeName));
    return {
      code: "media-type",
      message: `${name} takes ${types} ${noun}s, and this one is ${typeName(media.mimeType)}. Convert it or choose another.`,
    };
  }
  if (media.bytes > rule.maxBytes) {
    const size = sizeOf(media.bytes, Math.ceil);
    const limit = sizeOf(rule.maxBytes, Math.floor);
    return {
      code: "media-size",
      message: `This ${noun} is ${size}. ${name} takes ${limit} at most. Make it smaller or choose another.`,
    };
  }
  if (!hasShape(media, rule)) {
    const { min, max } = rule.aspectRatio!;
    return {
      code: "media-shape",
      message:
        media.width && media.height
          ? `${name} takes ${noun}s with a width of ${min} to ${max} times the height. Crop this one or choose another.`
          : unknown("size"),
    };
  }
  if (!hasLength(media, rule)) {
    return {
      code: "media-length",
      message:
        media.seconds == null
          ? unknown("length")
          : `${name} takes videos of ${secondsOf(rule)}. Trim this one or choose another.`,
    };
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
): Composed {
  const media = mediaOf(post, destination);
  return {
    title: post.title,
    ...textOf(post, destination, module),
    excerpt: post.excerpt,
    tags: [...post.tags],
    media: media && !misfit(media, module) ? media : null,
  };
}

/**
 * What the channel gets, with `{link}` still in it for the publisher to fill.
 * Nothing is shortened. Media that the module can't take is left out; if the
 * destination chose it, `problems` says so.
 */
export function compose(
  post: State,
  channelId: string,
  module: IntegrationModule,
): Composed {
  const destination = post.destinations.find(
    (candidate) => candidate.channelId === channelId,
  );
  if (destination === undefined) {
    throw new Error(`The post doesn't go to ${channelId}.`);
  }
  return composeFor(post, destination, module);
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
): Pick<Problem, "code" | "message">[] {
  const found: Pick<Problem, "code" | "message">[] = [];
  if (sent && sent.alt.trim() === "") {
    const message = `Add alt text that describes the ${nounOf(sent)}.`;
    found.push({ code: "alt-missing", message });
  }
  const { image, video } = module.content;
  const needed = [
    ...(image.use === "required" ? ["image"] : []),
    ...(video.use === "required" ? ["video"] : []),
  ];
  const isMissing =
    needed.length > 0 && !(sent && needed.includes(nounOf(sent)));
  // Why the file at hand won't do: said if it was chosen, or is the kind needed.
  const file = mediaOf(post, destination);
  const why = file && misfit(file, module);
  if (
    why &&
    (destination.mediaId !== null ||
      (isMissing && needed.includes(nounOf(file))))
  ) {
    found.push(why);
  } else if (isMissing) {
    const message = `${module.name} needs an ${needed.join(" or ")}. Set a cover, or choose one for this channel.`;
    found.push({ code: "media-missing", message });
  }
  return found;
}

function contentProblems(
  post: State,
  destination: Destination,
  module: IntegrationModule,
): Pick<Problem, "code" | "message">[] {
  const found: Pick<Problem, "code" | "message">[] = [];
  const add = (code: ProblemCode, message: string) =>
    found.push({ code, message });
  const { role } = destination;
  const { content, name } = module;
  const { text, markdown, media } = composeFor(post, destination, module);

  if (!content.roles.includes(role)) {
    add(
      "role-not-offered",
      `${name} can't be used ${AS[role]}. Choose another role or remove it.`,
    );
  }
  if (text.replaceAll(LINK, "").trim() === "") {
    add(
      "no-text",
      "There is nothing to say here. Write the post's text, or a text for this channel.",
    );
  }
  // The post refuses a main place or copy without a title, whatever its shape.
  const needsTitle =
    content.shape === "article" || role === "MAIN" || role === "COPY";
  if (needsTitle && post.title.trim() === "") {
    add("title-missing", "Add a title.");
  }
  const { maxLength } = content;
  const length = maxLength === undefined ? 0 : content.count(text);
  if (maxLength !== undefined && length > maxLength) {
    add(
      "too-long",
      `${name} takes up to ${maxLength} characters, and this text has ${length}. Shorten it.`,
    );
  }
  if (
    role === "TEASER" &&
    content.links === "clickable" &&
    !markdown.includes(LINK)
  ) {
    add(
      "link-missing",
      "Add {link} to the text, where the main post's link goes.",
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
  return [...found, ...mediaProblems(post, destination, module, media)];
}

/**
 * All that stands in the way of a review or of sending, in the order of the
 * destinations. Each message says what to do.
 */
export function problems(
  post: State,
  moduleOf: ModuleOf,
  channelOf: ChannelOf,
): Problem[] {
  if (post.destinations.length === 0) {
    const message = "Choose where the post goes.";
    return [{ channelId: null, code: "no-destination", message }];
  }
  const needsLink = post.destinations.some((destination) =>
    waitsForLink(destination, moduleOf),
  );
  return post.destinations.flatMap((destination) => {
    const { channelId, role } = destination;
    const found: Problem[] = [];
    const add = (code: ProblemCode, message: string) =>
      found.push({ channelId, code, message });
    const channel = channelOf(channelId);
    const module = moduleOf(channelId);
    if (!channel || !module) {
      add(
        "channel-gone",
        "This channel no longer exists. Remove it from the post or choose another one.",
      );
      return found;
    }
    if (!channel.enabled) {
      add(
        "channel-off",
        "This channel is switched off. Switch it on in settings, or remove it from the post.",
      );
    } else if (!channel.connected) {
      add(
        "channel-disconnected",
        "This channel isn't connected. Connect it in settings, or remove it from the post.",
      );
    }
    if (
      role === "MAIN" &&
      needsLink &&
      module.content.returnsLink === "never"
    ) {
      add(
        "main-without-link",
        `${module.name} gives no link back, so teasers and copies can't point to it. Choose another main place or remove them.`,
      );
    }
    for (const problem of contentProblems(post, destination, module)) {
      found.push({ channelId, ...problem });
    }
    return found;
  });
}
