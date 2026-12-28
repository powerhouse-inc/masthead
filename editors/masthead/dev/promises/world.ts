/** What the promises need of a newsroom, whichever it is. */
import type {
  Actions,
  Answer,
  Newsroom,
  PostDoc,
  Ready,
  Refusal,
} from "../../lib/newsroom.js";

/** Whose page it is: an admin, an editor, and two authors. */
export type Who = "ada" | "eli" | "bo" | "rae";
export type People = Record<Who, TestPage>;

/** Somebody at their own page. */
export interface TestPage {
  address: string;
  newsroom: Newsroom;
  /** Cuts the connection, or brings it back. */
  setOnline: (isOnline: boolean) => void;
  /** Ends once the page has what others have done until now. */
  catchUp: () => Promise<void>;
  /** The next question about the AI is answered, and nobody hears it. */
  loseNextAnswer: () => void;
  ready: () => Ready;
  actions: Actions;
  post: (postId: string) => PostDoc;
}

/** The channels, where posts really go out: pretended, on both newsrooms. */
export interface Outside {
  /** Connects a channel of the publication that was opened last. */
  connect: (channelId: string) => Promise<void>;
  /** What comes of every send from now on, on any channel but the blog. */
  says: (what: "sent" | "refused" | "unclear") => void;
  /** Whether whoever runs the server lets anything go out. */
  setPublishing: (isOn: boolean) => void;
  /** Ends once nothing more happens by itself, and all pages have it. */
  settle: () => Promise<void>;
  /** Everything that has arrived, in its order. */
  arrived: () => { channelId: string; text: string }[];
}

export interface World {
  /** A new publication, with pages for all of them. In Berlin, without slots. */
  open: () => Promise<People>;
  outside?: Outside;
  /** The address that another publication's blog had until now. */
  usedBefore?: () => Promise<string>;
  /** The service has made all videos that are on their way. */
  finishVideos: () => Promise<void>;
  stop?: () => Promise<void>;
}

/** What a page has beside its own parts. */
export function pageOf(
  parts: Pick<
    TestPage,
    "address" | "newsroom" | "setOnline" | "catchUp" | "loseNextAnswer"
  >,
): TestPage {
  const ready = () => {
    const now = parts.newsroom.snapshot();
    if (now.status !== "ready") throw new Error(`It is ${now.status}`);
    return now;
  };
  return {
    ...parts,
    ready,
    // Once it is there, it stays the same.
    actions: ready().actions,
    post(postId) {
      const post = ready().posts.find(({ id }) => id === postId);
      if (!post) throw new Error("This post isn't on the page");
      return post;
    },
  };
}

export async function value<T>(
  answering: Answer<T> | Promise<Answer<T>>,
): Promise<T> {
  const answer = await answering;
  if (answer.ok) return answer.value;
  throw new Error(`${answer.error.code}: ${answer.error.message}`);
}

export async function refusal(
  answering: Promise<Answer<unknown>>,
): Promise<Refusal> {
  const answer = await answering;
  if (answer.ok) throw new Error("It was allowed.");
  return answer.error;
}
