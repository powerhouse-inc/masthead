/**
 * How an integration module describes itself. The gallery, connect form,
 * composer, previews, AI limits and publisher all read it. It loads in the
 * browser, so nothing here or in a `module.ts` imports server code or React.
 */
import type { SourceOf } from "document-model";
import type {
  DestinationRole,
  MediaKind,
} from "../document-models/post/v1/definition.js";

/** How long a title or a summary may be, and what happens beyond that. */
export interface TextLimit {
  max: number;
  /** As the piece or the platform counts. */
  count: (text: string) => number;
  /**
   * "refused" stops the post. "shortened" and "replaced", where the platform
   * shows words of its own instead, are only noted.
   */
  beyond: "refused" | "shortened" | "replaced";
  /** Whether the text is shown at all. Without it, always. */
  applies?: (
    role: SourceOf<typeof DestinationRole>,
    media: SourceOf<typeof MediaKind> | undefined,
  ) => boolean;
}

export interface TitleLimit extends TextLimit {
  /** The signs of a title that stop the post, each once, to name them. */
  signs?: (title: string) => string[];
}

/** How a platform takes tags. */
export interface TagRule {
  /** How many it uses. */
  max: number;
  /** How long a tag may be. A longer one is left out, unless `longer` says so. */
  maxLength?: number;
  longer?: "shortened";
  /** The tags that won't arrive as written. `text` is what goes out. */
  lost: (tags: readonly string[], text: string) => LostTags;
}

/** By what is the matter with them, as each asks for something else. */
export interface LostTags {
  /** Beyond the number that is used. */
  tooMany: string[];
  tooLong: string[];
  /** Without a letter or digit, where a tag needs one. */
  noLetters: string[];
  shortened: string[];
}

/** What a module takes of images or of videos. */
export type MediaRule =
  | { use: "none" }
  | {
      use: "optional" | "required";
      /** MIME types. */
      types: string[];
      maxBytes: number;
      /** How long the alt text may be. */
      maxAlt?: number;
      /** How it is counted, if not as `length` does. */
      countAlt?: (alt: string) => number;
      /** Width divided by height. */
      aspectRatio?: { min: number; max: number };
      /** For videos. */
      minSeconds?: number;
      maxSeconds?: number;
    };

export interface IntegrationModule {
  id: string;
  name: string;
  category: "social" | "publishing" | "newsletter" | "community" | "automation";
  summary: string;
  content: {
    /** Whether it gets a short social text or the whole post. */
    shape: "short" | "article";
    roles: SourceOf<typeof DestinationRole>[];
    maxLength?: number;
    /**
     * The limit of one connection, from its channel's settings, where it can
     * differ from `maxLength`. Undefined if the settings say nothing.
     */
    maxLengthFor?: (
      settings: readonly { key: string; value: string }[],
    ) => number | undefined;
    /** A shorter limit for a post that goes out with an image or a video. */
    maxLengthWithMedia?: number;
    /**
     * The length as the platform counts it. It must weigh `{link}` as the link
     * that is filled in for it, not as its six characters: `countX` does, and
     * `countWithLink` of `lib/text` makes such a counter.
     */
    count: (text: string) => number;
    /** What `count` is given: the text made plain, unless this says otherwise. */
    counts?: "markdown";
    /** What `count` counts, if not characters. */
    unit?: "bytes";
    /** For articles that go without the images in their text. */
    bodyImages?: "left-out";
    /** Left out where the platform takes them as they are. */
    title?: TitleLimit;
    excerpt?: TextLimit;
    tags?: TagRule;
    links: "clickable" | "plain";
    returnsLink: "always" | "sometimes" | "never";
    canonical: boolean;
    /**
     * It sends an email that can't be taken back. The app then shows how many
     * people get it, from the connection's name, and asks once more.
     */
    audience?: true;
    image: MediaRule;
    video: MediaRule;
    /** It is told which images and videos were made with AI, to say so. */
    marksAi?: true;
  };
  delivery:
    | { kind: "blog" }
    | {
        kind: "handoff";
        openUrl: string;
        steps: string[];
        /**
         * For a platform where all pages are on its own site: which of them can
         * be somebody's own, and one for people to see what is meant.
         */
        ownPage?: { fits: (address: URL) => boolean; example: string };
      }
    | {
        kind: "piece";
        pieceName: string;
        pieceVersion: string;
        actionName: string;
      };
  /**
   * People sign in on the platform's own page, as its piece asks. Everywhere
   * else they paste a key.
   */
  signIn?: true;
  /** What trying the connection costs, where the platform charges for it. */
  testCost?: string;
  /** Cost, limits and requirements, shown before connecting. */
  notes: string[];
  setupUrl?: string;
}

/**
 * What a module gets to send, and the inputs of every piece's `publish` action
 * in `pieces/shared/publish.ts`.
 */
export interface PublishInput {
  role: SourceOf<typeof DestinationRole>;
  title: string;
  /** The text of this destination, with its link filled in. */
  text: string;
  html: string;
  markdown: string;
  excerpt: string;
  tags: string[];
  /** The main post, for a teaser or a copy. */
  link?: string;
  canonicalUrl?: string;
  media: {
    url: string;
    kind: SourceOf<typeof MediaKind>;
    mimeType: string;
    bytes: number;
    alt: string;
    aiGenerated: boolean;
    /** In pixels, if known. */
    width?: number;
    height?: number;
  }[];
  deliveryId: string;
  /**
   * Set when an earlier try with the same delivery id may have gone out, and a
   * person wants to send it all the same. Never after "not sent". If the piece
   * can't look up what an earlier try did, it then never says "refused".
   */
  repeat?: boolean;
}
