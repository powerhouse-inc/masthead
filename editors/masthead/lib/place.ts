/**
 * Which of the app's screens is open. It is in the address after `#`, so Back,
 * a reload and a link sent to somebody work, and Connect's own address stays as
 * it is.
 */
export const VIEWS = [
  "desk",
  "calendar",
  "board",
  "integrations",
  "new",
  "post",
  "settings",
] as const;
export type View = (typeof VIEWS)[number];

export interface Place {
  view: View;
  /** The post, the channel, or the time of a new post's slot. */
  id: string | null;
  /** More of it: a post's channel, or the new post's slot. */
  detail: string | null;
  /**
   * What stands after `?`, for a screen that keeps its filters in the address.
   * Left out if there is nothing.
   */
  search?: string;
  /**
   * The screen before, if somebody came from there and not from outside. `placeIn`
   * can't know it, and `usePlace` does.
   */
  from?: View;
  /** The last screen that wasn't a post, as posts are opened from all of them. */
  opener?: View;
}

const DESK: Place = { view: "desk", id: null, detail: null };

export function hrefOf(
  view: View,
  id: string | null = null,
  detail: string | null = null,
): string {
  const parts = [id, detail].filter((part) => part !== null);
  return `#/${[view, ...parts.map(encodeURIComponent)].join("/")}`;
}

export function placeIn(hash: string): Place {
  // In a part of the way, `hrefOf` writes a question mark as %3F.
  const [way, ...more] = hash.split("?");
  const search = more.join("?");
  const [start, name, ...rest] = way.split("/");
  const view = VIEWS.find((candidate) => candidate === name);
  if (start !== "#" || view === undefined) return DESK;
  try {
    const [id = null, detail = null] = rest.map(decodeURIComponent);
    if (view === "post" && id === null) return DESK;
    return { view, id, detail, ...(search === "" ? {} : { search }) };
  } catch {
    return DESK;
  }
}
