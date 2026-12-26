/**
 * How much a post can hold, a publication, and one call of the API. Without a
 * limit, one person could slow down everybody else on the Switchboard. The API
 * refuses more, and the app can say so while somebody still writes.
 *
 * The address of a post isn't here: the document model knows how long it can be.
 */
export const LIMITS = {
  // Characters, as `length` counts them.
  title: 300,
  summary: 2000,
  body: 200_000,
  tag: 100,
  brief: 20_000,
  comment: 5000,
  /** What a place has instead of the body. */
  placeText: 100_000,
  altText: 2000,
  /** The body and the texts of all places together. */
  allTexts: 500_000,
  /** A person's, a publication's, a channel's or a preset's. */
  name: 100,
  /** What a slot is called. */
  label: 100,
  tagline: 300,
  styleGuide: 20_000,
  /** Of a channel, such as the address of a page. */
  setting: 2000,
  /** An id, and every other text that has no limit of its own here. */
  plain: 200,
  // How many of them.
  tags: 50,
  places: 30,
  media: 50,
  comments: 300,
  reviews: 200,
  /** Every other list. */
  items: 500,
  /** Changes in one call, and the size of all of them. */
  actions: 100,
  bytes: 1_000_000,
} as const;

export type Limit = keyof typeof LIMITS;

const most = (what: Limit) => LIMITS[what].toLocaleString("en");
/** For what can have an emoji in it, and is short enough to be counted. */
const shorten = (what: Limit) =>
  `Shorten it to ${most(what)} characters. An emoji counts as two or more.`;

/** What somebody can do who has reached the limit. */
export const WHAT_TO_DO: Record<Limit, string> = {
  title: `The title is too long. ${shorten("title")}`,
  summary: `The summary is too long. ${shorten("summary")}`,
  body: `The text is too long. Shorten it to ${most("body")} characters, or make two posts of it.`,
  tag: `One of the tags is too long. ${shorten("tag")}`,
  brief: `The brief is too long. Shorten it to ${most("brief")} characters.`,
  comment: `The comment is too long. Shorten it to ${most("comment")} characters, or write two.`,
  placeText: `The text for one of the channels is too long. Shorten it to ${most("placeText")} characters.`,
  altText: `The description of the image or video is too long. ${shorten("altText")}`,
  allTexts: `The text and those for the channels are too long together. Shorten them to ${most("allTexts")} characters in all.`,
  name: `The name is too long. ${shorten("name")}`,
  label: `The slot’s name is too long. ${shorten("label")}`,
  tagline: `The tagline is too long. ${shorten("tagline")}`,
  styleGuide: `The style guide is too long. Shorten it to ${most("styleGuide")} characters.`,
  setting: `What is entered for the channel is too long. Shorten it to ${most("setting")} characters.`,
  plain: `The app sent something that is too long to be right, with more than ${most("plain")} characters. Reload the page and try again.`,
  tags: `The post has too many tags. Keep ${most("tags")} at most.`,
  places: `The post goes to too many channels. Choose ${most("places")} at most.`,
  media: `The post can have ${most("media")} images and videos. Remove one before you add another.`,
  comments: `The post can have ${most("comments")} comments. Remove one of yours before you write another, or ask an editor to remove some.`,
  reviews: `The post can have ${most("reviews")} reviews. Copy its text into a new post and have that one reviewed.`,
  items: `The app sent a list that is too long to be right, with more than ${most("items")} entries. Reload the page and try again.`,
  actions: `These are too many changes at once. Save them in parts, ${most("actions")} at most.`,
  bytes:
    "This is too much for one change, which can have 1 MB. Save it in parts, such as one channel after the other.",
};

/** The limits by the field that a text is in. All others are `plain`. */
const TEXTS = new Map<string, Limit | null>([
  // The document models refuse a long one, each with its own number.
  ["slug", null],
  ["title", "title"],
  ["excerpt", "summary"],
  ["body", "body"],
  ["tags", "tag"],
  ["brief", "brief"],
  ["comment", "comment"],
  ["text", "placeText"],
  ["alt", "altText"],
  ["name", "name"],
  ["label", "label"],
  ["tagline", "tagline"],
  ["styleGuide", "styleGuide"],
  ["value", "setting"],
  // The service names it, and nobody can shorten it.
  ["accountLabel", "setting"],
]);
const LISTS = new Map<string, Limit>([
  ["tags", "tags"],
  ["destinations", "places"],
]);

/** What is too long or too much in an operation's input, or a whole action. */
export function tooLongIn(type: string, input: unknown): Limit | undefined {
  const look = (value: unknown, field: string): Limit | undefined => {
    if (typeof value === "string") {
      const isComment = type === "ADD_COMMENT" && field === "text";
      const own = TEXTS.get(field);
      if (own === null) return undefined;
      const what = isComment ? "comment" : (own ?? "plain");
      return value.length > LIMITS[what] ? what : undefined;
    }
    if (typeof value !== "object" || value === null) return undefined;
    if (Array.isArray(value)) {
      const what = LISTS.get(field) ?? "items";
      return value.length > LIMITS[what]
        ? what
        : first(value, (one) => look(one, field));
    }
    return first(Object.entries(value), ([key, inner]) => look(inner, key));
  };
  return look(input, "");
}

/** The first answer that isn't undefined. */
function first<T, TAnswer>(
  list: readonly T[],
  ask: (one: T) => TAnswer | undefined,
): TAnswer | undefined {
  for (const one of list) {
    const answer = ask(one);
    if (answer !== undefined) return answer;
  }
  return undefined;
}

/** What of a post grows with each change. */
interface Growing {
  body: string;
  destinations: readonly { text?: string | null }[];
  media: readonly unknown[];
  comments: readonly unknown[];
  reviews: readonly unknown[];
  /** Once it is out, each place has reviews of its own. */
  deliveries: readonly { reviews: readonly unknown[] }[];
}

const amountsIn = ({
  body,
  destinations,
  media,
  comments,
  reviews,
  deliveries,
}: Growing) => ({
  allTexts: destinations.reduce(
    (sum, { text }) => sum + (text?.length ?? 0),
    body.length,
  ),
  media: media.length,
  comments: comments.length,
  reviews: deliveries.reduce(
    (sum, delivery) => sum + delivery.reviews.length,
    reviews.length,
  ),
});

/** What a post would have too much of after a change that adds to it. */
export function tooMuchAfter(
  before: Growing,
  after: Growing,
): Limit | undefined {
  const [had, has] = [amountsIn(before), amountsIn(after)];
  return (["allTexts", "media", "comments", "reviews"] as const).find(
    (what) => has[what] > LIMITS[what] && has[what] > had[what],
  );
}
