/** What the page says when the AI has answered, wherever the person is by then. */
import type { Task } from "./ai-door.js";
import type { AiVideo } from "./newsroom.js";

/** What was asked for, as `questions.ts` calls it. */
type Kind =
  | "draft"
  | "rewrite"
  | "teasers"
  | "check"
  | "prompt"
  | "images"
  | "video";

/** Where the answer is found. */
export const TASK_OF: Record<Kind, Task> = {
  ...({ draft: "draft", rewrite: "rewrite", teasers: "teasers" } as const),
  ...({ check: "check", prompt: "image", images: "image" } as const),
  video: "video",
};

const THERE: Record<Kind, (about: string) => string> = {
  draft: (about) => `The draft${about} is here.`,
  rewrite: (about) => `The other version${about} is here.`,
  teasers: (about) => `The teasers${about} are here.`,
  check: (about) => `The remarks${about} are here.`,
  prompt: (about) => `The prompt for an image${about} is here.`,
  images: (about) => `The images${about} are here.`,
  video: (about) => `The video${about} is being made.`,
};
const NOT: Record<Kind, (about: string) => string> = {
  draft: (about) => `There is no draft${about}.`,
  rewrite: (about) => `There is no other version${about}.`,
  teasers: (about) => `There are no teasers${about}.`,
  check: (about) => `There are no remarks${about}.`,
  prompt: (about) => `There is no prompt for an image${about}.`,
  images: (about) => `There are no images${about}.`,
  video: (about) => `No video${about} was begun.`,
};

/** `title` is the post's, quoted, or null for whoever looks at it. */
export function answerSays(
  kind: Kind,
  isThere: boolean,
  title: string | null,
): string {
  const about = title === null ? "" : ` for ${title}`;
  if (isThere) return THERE[kind](about);
  return `${NOT[kind](about)} The AI says why.`;
}

export function videoSays(
  { state }: Pick<AiVideo, "state">,
  title: string | null,
): string {
  const about = title === null ? "" : ` for ${title}`;
  switch (state) {
    case "RUNNING":
      return `The video${about} is being made.`;
    case "READY":
      return `The video${about} is ready.`;
    case "FAILED":
      return `The video${about} couldn’t be made.`;
    case "UNCLEAR":
      return `Nobody knows what became of the video${about}.`;
  }
}
