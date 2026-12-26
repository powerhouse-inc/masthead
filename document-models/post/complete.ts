/**
 * What a post needs before others review it, and before it goes out. Without
 * it nothing of the post goes anywhere. The reducers, the API and the browser
 * app all use this file, so it imports nothing that needs a server or React.
 */

interface Post {
  title: string;
  body: string;
  destinations: readonly {
    channelId: string;
    role: string;
    text?: string | null;
  }[];
}

export interface Missing {
  /** The name of the error with which the document refuses the post. */
  error: "DestinationNeeded" | "TextNeeded" | "TitleNeeded" | "LinkNotFilled";
  /** The place whose text it is about, or null if it is the whole post. */
  channelId: string | null;
}

export const isBlank = (text: string | null | undefined) =>
  text == null || text.trim() === "";

/** Whether the body or a destination has any text. */
export const hasText = ({
  body,
  destinations,
}: Pick<Post, "body" | "destinations">) =>
  !isBlank(body) || destinations.some(({ text }) => !isBlank(text));

/** Whether a text has a `{link}` that no link is filled into. */
export const hasOpenLink = (role: string, text: string) =>
  (role === "MAIN" || role === "POST") && text.includes("{link}");

/** The first thing that the post lacks, or null if it is complete. */
export function missingIn({ title, body, destinations }: Post): Missing | null {
  if (destinations.length === 0) {
    return { error: "DestinationNeeded", channelId: null };
  }
  if (!hasText({ body, destinations })) {
    return { error: "TextNeeded", channelId: null };
  }
  if (
    isBlank(title) &&
    destinations.some(({ role }) => role === "MAIN" || role === "COPY")
  ) {
    return { error: "TitleNeeded", channelId: null };
  }
  const open = destinations.find(({ role, text }) =>
    hasOpenLink(role, text ?? body),
  );
  return open ? { error: "LinkNotFilled", channelId: open.channelId } : null;
}
