/**
 * The page's copy of a publication, from the answers of `mastheadRoom`. The
 * first one is everything, and each later one only what has changed since.
 *
 * Ask one at a time, each with the `mark` of the last answer that was put in.
 * Then nothing in the copy ever goes back.
 */
import type { GlobalStateOf } from "document-model";
import type { ReviewRules } from "../document-models/post/approval.js";
import type { Post } from "../document-models/post/index.js";
import type { Publication } from "../document-models/publication/index.js";
import type { Authors } from "./authors.js";
import type { Role } from "./roles.js";

type PostState = GlobalStateOf<typeof Post>;

/** A post, as the app's `PostDoc` has it. */
export interface PagePost {
  id: string;
  revision: number;
  changedAt: string;
  state: PostState;
  approved: Pick<
    PostState,
    | "title"
    | "slug"
    | "excerpt"
    | "body"
    | "tags"
    | "media"
    | "coverId"
    | "destinations"
    | "contentRevision"
    | "contributors"
    | "reviews"
  > | null;
  authors: Authors;
  changedBy: string | null;
  outside: readonly {
    url: string;
    state: "COPYING" | "COPIED" | "FAILED";
    why: string | null;
  }[];
}

interface PageAiUse {
  model: string;
  mayKeep: boolean;
  privacy: string;
  problem: string | null;
}

/** What `mastheadRoom` answers, with all of its fields. */
export interface RoomAnswer {
  mark: string;
  isAll: boolean;
  time: string;
  from: string | null;
  me: { id: string; name: string; role: Role };
  publication: {
    id: string;
    revision: number;
    state: GlobalStateOf<typeof Publication>;
    rules: ReviewRules;
  } | null;
  around: {
    ai: {
      key: "SWITCHBOARD" | "PUBLICATION" | null;
      missing: string | null;
      ownKeyMissing: string | null;
      text: PageAiUse | null;
      image: PageAiUse | null;
      video: PageAiUse | null;
      videosLostOnNewKey: number | null;
      videosLostOnKeyRemoval: number | null;
    };
    workflowsMissing: string | null;
    workflowsNearby: boolean;
    driveAddress: string | null;
    blogAddress: string | null;
    warning: string | null;
  } | null;
  posts: readonly PagePost[];
  gone: readonly string[];
  here: readonly { postId: string; personId: string; isWriting: boolean }[];
}

export interface PageCopy extends Pick<
  RoomAnswer,
  "mark" | "from" | "me" | "here"
> {
  publication: NonNullable<RoomAnswer["publication"]>;
  around: NonNullable<RoomAnswer["around"]>;
  /** By id, in the order in which they came. */
  posts: ReadonlyMap<string, PagePost>;
}

/**
 * The copy with the answer in it. What the answer doesn't name stays the same
 * object, so a page draws only what has changed.
 */
export function withAnswer(
  copy: PageCopy | null,
  answer: RoomAnswer,
): PageCopy {
  const { mark, from, me, here } = answer;
  const before = answer.isAll ? null : copy;
  const publication = answer.publication ?? before?.publication;
  const around = answer.around ?? before?.around;
  if (!publication || !around) {
    throw new Error("The first answer of a room has to be everything");
  }
  let posts = before?.posts ?? new Map<string, PagePost>();
  if (answer.posts.length > 0 || answer.gone.length > 0) {
    const next = new Map(posts);
    for (const id of answer.gone) next.delete(id);
    for (const post of answer.posts) next.set(post.id, post);
    posts = next;
  }
  return { mark, from, me, here, publication, around, posts };
}
