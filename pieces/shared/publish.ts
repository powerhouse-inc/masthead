/**
 * The one action every piece has. All pieces take the same input and return the
 * same output, so Masthead needs no translation per platform.
 */
import {
  type ActionContext,
  createAction,
  type PieceAuthProperty,
  Property,
  PropertyType,
} from "@powerhousedao/pieces-framework";
import type { PublishInput } from "../../integrations/types.js";
import { afterPosting, PostRefused, Unclear } from "./errors.js";
import { hasSecret, labelOf, safeMessage, secretsOf } from "./hide.js";
import { httpsUrl } from "./http.js";
import type { MediaItem } from "./media.js";
import {
  checkSeal,
  MEDIA_FIELDS,
  SEAL_KEY,
  SEALED_CONTENT,
  type Sealed,
} from "./seal.js";

export interface Published {
  /** What the platform calls the post. */
  id: string;
  /** The live address, or null if the platform has none. */
  url: string | null;
}

const ROLES: Record<PublishInput["role"], string> = {
  MAIN: "The main place, with the full post",
  TEASER: "A teaser that points to the main post",
  COPY: "A copy of the full post",
  POST: "A post of its own",
};

/**
 * Every input of a post. `satisfies` fails when a field is missing here or in
 * `PublishInput`, which keeps the seal's field list honest.
 */
export const CONTENT_FIELDS = {
  role: Property.StaticDropdown({
    displayName: "What this is",
    required: true,
    defaultValue: "POST",
    options: {
      options: Object.entries(ROLES).map(([value, label]) => ({
        value,
        label,
      })),
    },
  }),
  title: Property.ShortText({ displayName: "Title", required: false }),
  text: Property.LongText({
    displayName: "Text",
    description: "Without formatting, and with its links written out.",
    required: false,
  }),
  html: Property.LongText({ displayName: "Text as HTML", required: false }),
  markdown: Property.LongText({
    displayName: "Text as Markdown",
    required: false,
  }),
  excerpt: Property.LongText({ displayName: "Summary", required: false }),
  tags: Property.Array({ displayName: "Tags", required: false }),
  link: Property.ShortText({
    displayName: "Link to the main post",
    description: "Only for a teaser or a copy.",
    required: false,
  }),
  canonicalUrl: Property.ShortText({
    displayName: "Original address",
    description:
      "Where the full post was published first. Platforms that can will name it as the original.",
    required: false,
  }),
  media: Property.Json({
    displayName: "Images and videos",
    description:
      "A JSON list. Each entry has url, kind (IMAGE or VIDEO), mimeType, bytes, alt and aiGenerated, and width and height in pixels if you know them.",
    required: false,
  }),
  deliveryId: Property.ShortText({
    displayName: "Delivery id",
    description:
      "Any text that is different for each post. Some platforms use it to ignore a request that arrives twice.",
    required: true,
  }),
  repeat: Property.Checkbox({
    displayName: "This is another try",
    description:
      "Turn it on if a step with the same delivery id ran before. If nobody can tell what that one did, the step then says so.",
    required: false,
  }),
} satisfies Record<keyof PublishInput, unknown>;

/**
 * What a post takes, and on top the seal and the connection it is for. The seal
 * isn't part of a post, so it stays out of `PublishInput` and `CONTENT_FIELDS`.
 */
const FIELDS = {
  ...CONTENT_FIELDS,
  seal: Property.ShortText({
    displayName: "Masthead's seal",
    description: "Set by Masthead. Leave it empty.",
    required: false,
  }),
  sealConnectionId: Property.ShortText({
    displayName: "The connection the seal is for",
    required: false,
  }),
};

/** What a look for an earlier try found, or undefined if there is nothing. */
export type Found<Unfinished = never, Session = never> =
  | { published: Published }
  /** Such as a draft, which the platform may still be sending. */
  | { unfinished: Unfinished }
  /** Nothing is there. This is what the look needed, for `publish` to use. */
  | { session: Session }
  | undefined;

const EARLIER_TRY =
  "An earlier try may have sent this already. Look at the channel before you send it again. This try failed:";

const isTrue = (value: unknown) => value === true || value === "true";
const isText = (value: unknown): value is string => typeof value === "string";
const textOf = (value: unknown) => (isText(value) ? value : "");

function isMediaItem(value: unknown): value is MediaItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    isText(item.url) &&
    (item.kind === "IMAGE" || item.kind === "VIDEO") &&
    isText(item.mimeType) &&
    typeof item.bytes === "number" &&
    isText(item.alt) &&
    typeof item.aiGenerated === "boolean" &&
    [item.width, item.height].every(
      (size) => size === undefined || size === null || typeof size === "number",
    )
  );
}

/** A file with nothing on it that the seal doesn't cover. */
function fileOf(item: MediaItem): MediaItem {
  const file = Object.fromEntries(
    MEDIA_FIELDS.map((name) => [name, item[name]]),
  ) as unknown as MediaItem;
  // A post's state has null where a size isn't known.
  if (!file.width) delete file.width;
  if (!file.height) delete file.height;
  return file;
}

/** The input as the engine gives it. Refuses what no piece could send. */
function readInput(fields: Record<string, unknown>): PublishInput {
  const { role, tags = [], media = [], deliveryId } = fields;
  if (!isText(role) || !Object.hasOwn(ROLES, role)) {
    throw new PostRefused("Set the role to MAIN, TEASER, COPY or POST.");
  }
  if (textOf(deliveryId).trim() === "") {
    throw new PostRefused("Enter a delivery id.");
  }
  // It goes into a header.
  if (!/^[\x20-\x7e]+$/.test(textOf(deliveryId))) {
    throw new PostRefused(
      "Use only plain letters, digits and signs such as - in the delivery id.",
    );
  }
  if (!Array.isArray(tags) || !tags.every(isText)) {
    throw new PostRefused("Enter the tags as a list of words.");
  }
  if (!Array.isArray(media) || !media.every(isMediaItem)) {
    throw new PostRefused(
      "Enter the images and videos as a JSON list. Each entry needs url, kind (IMAGE or VIDEO), mimeType, bytes, alt and aiGenerated.",
    );
  }
  return {
    role: role as PublishInput["role"],
    title: textOf(fields.title),
    text: textOf(fields.text),
    html: textOf(fields.html),
    markdown: textOf(fields.markdown),
    excerpt: textOf(fields.excerpt),
    tags,
    link: textOf(fields.link) || undefined,
    canonicalUrl: textOf(fields.canonicalUrl) || undefined,
    media: media.map(fileOf),
    deliveryId: textOf(deliveryId),
    repeat: isTrue(fields.repeat),
  };
}

/** The fields of a sign-in form. Other kinds of sign-in have none. */
const propsOf = (auth: PieceAuthProperty) =>
  auth.type === PropertyType.CUSTOM_AUTH
    ? (auth.props as Record<string, { type: string }>)
    : {};

/** Everything of a post that has no place in an error message. */
const contentOf = (fields: Record<string, unknown>): string[] => {
  const { title, text, html, markdown, excerpt, tags, media } = fields;
  const alts = Array.isArray(media)
    ? media.map((item) => (item as Partial<MediaItem> | null)?.alt)
    : [];
  const words: unknown[] = Array.isArray(tags) ? tags : [tags];
  return [title, text, html, markdown, excerpt, ...words, ...alts].filter(
    isText,
  );
};

/** The connection's own seal key, if Masthead gave it one. */
function sealKeyOf(auth: unknown): string | undefined {
  const props = (auth as { props?: Record<string, unknown> } | null)?.props;
  const key = props?.[SEAL_KEY];
  return typeof key === "string" && key !== "" ? key : undefined;
}

const NOT_APPROVED =
  "Masthead hasn't approved this post, so it isn't sent. Send it from Masthead.";
/** An earlier try with the same id may already have gone out. */
const MAYBE_SENT =
  "Masthead can't confirm this post, so it isn't sent again by itself. An earlier try may have gone out; look at the channel.";

/**
 * Refuses a post that Masthead's seal doesn't fit. A connection without a key,
 * which somebody made for a workflow of their own, has no seal and is let
 * through. On a repeat nothing says "refused", because an earlier try may have
 * posted. The reason never names the key.
 */
function requireSeal(
  key: string | undefined,
  fields: Record<string, unknown>,
  repeat: boolean,
): void {
  if (key === undefined) return;
  // Read before the seal is checked, so bad input is refused the same way.
  readInput(fields);
  const connectionId = textOf(fields.sealConnectionId);
  const content = Object.fromEntries(
    SEALED_CONTENT.map((name) => [name, fields[name] ?? null]),
  ) as Sealed;
  const result = checkSeal(key, connectionId, content, fields.seal);
  if (result === "ok") return;
  if (repeat) throw new Unclear(MAYBE_SENT);
  throw new PostRefused(NOT_APPROVED);
}

interface Given<Auth extends PieceAuthProperty> {
  auth: ActionContext<Auth>["auth"];
  input: PublishInput;
}

/**
 * Builds a piece's `publish` action. The engine runs it once and never repeats
 * it. `publish` gets the connection as `context.auth` has it, sends the post
 * and returns its id and address, as the platform gave them.
 *
 * If the platform can tell what became of an earlier try with the same delivery
 * id, `lookUp` asks it, before anything can be refused: what is there is never
 * sent again, and as long as nobody knows, no failure says "refused".
 *
 * Nothing of that is trusted: an address people shouldn't be sent to becomes
 * null, an id that isn't harmless becomes the delivery id, and an error keeps
 * its name but not the credentials and the post in its message.
 */
export function publishAction<
  Auth extends PieceAuthProperty,
  Unfinished = never,
  Session = never,
>({
  auth,
  timeoutSeconds = 60,
  lookUp,
  publish,
}: {
  auth: Auth;
  /** Longer than all requests of the piece may take together. */
  timeoutSeconds?: number;
  /** Only reads. */
  lookUp?: (given: Given<Auth>) => Promise<Found<Unfinished, Session>>;
  publish: (
    given: Given<Auth> & {
      /** What `lookUp` found. Go on with it, and make nothing beside it. */
      unfinished?: Unfinished;
      session?: Session;
    },
  ) => Promise<Published>;
}) {
  return createAction({
    auth,
    // Saved workflows hold this name.
    name: "publish",
    displayName: "Publish a post",
    description: "Posts once. A failed step is never repeated by itself.",
    requireReactor: false,
    defaultTimeoutSeconds: timeoutSeconds,
    defaultRetry: { maxAttempts: 1 },
    props: FIELDS,
    outputSchema: {
      fields: [
        { key: "id", label: "Id" },
        { key: "url", label: "Live address" },
      ],
    },
    /** For "Test step" in Workflow Studio, which would post for real. */
    test: () =>
      Promise.resolve({ id: "example", url: "https://example.com/example" }),
    async run(context): Promise<Published> {
      const fields: Record<string, unknown> = context.propsValue;
      const sealKey = sealKeyOf(context.auth);
      const hidden = {
        secrets: [
          ...secretsOf(propsOf(auth), context.auth),
          ...(sealKey ? [sealKey] : []),
        ],
        content: contentOf(fields),
        text: textOf(fields.text),
      };
      try {
        requireSeal(sealKey, fields, isTrue(fields.repeat));
        const look = async () => {
          const input = readInput(fields);
          const auth = context.auth as ActionContext<Auth>["auth"];
          const given = { auth, input };
          return { given, found: await lookUp?.(given) };
        };
        const { given, found } = await (lookUp && isTrue(fields.repeat)
          ? afterPosting(look, EARLIER_TRY)
          : look());
        const { input } = given;
        let published: Published;
        if (found && "published" in found) {
          ({ published } = found);
        } else {
          const send = () => publish({ ...given, ...found });
          published = await (found && "unfinished" in found
            ? afterPosting(send, EARLIER_TRY)
            : send());
        }
        const url = httpsUrl(published.url);
        return {
          id: labelOf(published.id, hidden) || input.deliveryId,
          url: url !== null && hasSecret(url, hidden.secrets) ? null : url,
        };
      } catch (thrown) {
        const { name = "Error" } = (thrown ?? {}) as Partial<Error>;
        // A new error, because others carry the request and its headers along.
        const error = new Error(safeMessage(thrown, hidden));
        error.name = name;
        throw error;
      }
    },
  });
}
