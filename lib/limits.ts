/**
 * How much a post can hold, a member's name, and one call of the API. Without a
 * limit, one person could slow down everybody else on the Switchboard. The API refuses
 * more, and the app can say so while somebody still writes.
 *
 * The address isn't here: the document model knows how long one can be.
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
  /** A member's. */
  name: 100,
  /** The body and the texts of all places together. */
  allTexts: 500_000,
  // How many of them.
  tags: 50,
  places: 30,
  media: 50,
  comments: 300,
  /** Changes in one call, and the size of all of them. */
  actions: 100,
  bytes: 1_000_000,
} as const;

export type Limit = keyof typeof LIMITS;

const most = (what: Limit) => LIMITS[what].toLocaleString("en");

/** What somebody can do who has reached the limit. */
export const WHAT_TO_DO: Record<Limit, string> = {
  title: `The title is too long. Shorten it to ${most("title")} characters.`,
  summary: `The summary is too long. Shorten it to ${most("summary")} characters.`,
  body: `The text is too long. Shorten it to ${most("body")} characters, or make two posts of it.`,
  tag: `One of the tags is too long. Shorten it to ${most("tag")} characters.`,
  brief: `The brief is too long. Shorten it to ${most("brief")} characters.`,
  comment: `The comment is too long. Shorten it to ${most("comment")} characters, or write two.`,
  placeText: `The text for one of the channels is too long. Shorten it to ${most("placeText")} characters.`,
  altText: `The description of the image or video is too long. Shorten it to ${most("altText")} characters.`,
  name: `The name is too long. Shorten it to ${most("name")} characters.`,
  allTexts: `The text and those for the channels are too long together. Shorten them to ${most("allTexts")} characters in all.`,
  tags: `The post has too many tags. Keep ${most("tags")} at most.`,
  places: `The post goes to too many channels. Choose ${most("places")} at most.`,
  media: `The post can have ${most("media")} images and videos. Remove one before you add another.`,
  comments: `The post can have ${most("comments")} comments. Remove one before you write another.`,
  actions: `These are too many changes at once. Save them in parts, ${most("actions")} at most.`,
  bytes:
    "This is too much for one change, which can have 1 MB. Save it in parts, such as one channel after the other.",
};

/** The fields that somebody writes text in, but for `text` itself. */
const TEXTS: Record<string, Limit> = {
  title: "title",
  excerpt: "summary",
  body: "body",
  brief: "brief",
  comment: "comment",
  alt: "altText",
};

/** What is too long or too much in the input of a post's operation. */
export function tooLongIn(type: string, input: unknown): Limit | undefined {
  const fields = Object(input) as Record<string, unknown>;
  const tags = listIn(fields.tags);
  const destinations = listIn(fields.destinations);
  if (tags.length > LIMITS.tags) return "tags";
  if (destinations.length > LIMITS.places) return "places";
  const texts: [text: unknown, what: Limit][] = [
    [fields.text, type === "ADD_COMMENT" ? "comment" : "placeText"],
  ];
  for (const field in TEXTS) texts.push([fields[field], TEXTS[field]]);
  for (const tag of tags) texts.push([tag, "tag"]);
  for (const place of destinations) {
    texts.push([(Object(place) as { text?: unknown }).text, "placeText"]);
  }
  return texts.find(
    ([text, what]) => typeof text === "string" && text.length > LIMITS[what],
  )?.[1];
}

const listIn = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/** What of a post grows with each change. */
interface Growing {
  body: string;
  destinations: readonly { text?: string | null }[];
  media: readonly unknown[];
  comments: readonly unknown[];
}

const amountsIn = ({ body, destinations, media, comments }: Growing) => ({
  allTexts: destinations.reduce(
    (sum, { text }) => sum + (text?.length ?? 0),
    body.length,
  ),
  media: media.length,
  comments: comments.length,
});

/** What a post would have too much of after a change that adds to it. */
export function tooMuchAfter(
  before: Growing,
  after: Growing,
): Limit | undefined {
  const [had, has] = [amountsIn(before), amountsIn(after)];
  return (["allTexts", "media", "comments"] as const).find(
    (what) => has[what] > LIMITS[what] && has[what] > had[what],
  );
}
