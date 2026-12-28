/** Makes the app's snapshot from the page's copy. */
import type { PageCopy } from "../../../../lib/page-copy.js";
import type { AiKind, AiState, PostDoc, Ready } from "../newsroom.js";

/** What stays the same as long as the person is here. */
export type Standing = Pick<
  Ready,
  "modules" | "loadMedia" | "loadCopy" | "syncTime" | "lookAt" | "actions"
> & { loadOlder: NonNullable<Ready["older"]>["load"] };

/** What isn't in the copy. */
export interface Outer {
  online: boolean;
  offset: number;
  /** The time of a copy that the server hasn't confirmed yet. */
  asOf: number | null;
  /** Why nothing works now, though there is a connection. */
  trouble: string | null;
}

/** Remembers the last result, for the same input. */
function once<TIn, TOut>(make: (input: TIn) => TOut): (input: TIn) => TOut {
  let last: { input: TIn; output: TOut } | undefined;
  return (input) => {
    if (last?.input !== input) last = { input, output: make(input) };
    return last.output;
  };
}

const KINDS: readonly AiKind[] = ["text", "image", "video"];

function aiOf({ ai }: PageCopy["around"]): AiState {
  const { text, image, video, ...rest } = ai;
  const all = { text, image, video };
  const uses = KINDS.flatMap((kind) => {
    const use = all[kind];
    return use ? [[kind, use] as const] : [];
  });
  return { ...rest, uses: Object.fromEntries(uses) };
}

/** Without the place where an article's own part goes. */
const startOf = (address: string | null) =>
  address?.replace(/\{slug\}.*$/s, "") ?? null;

/** Gives the same object as long as nothing in it has changed. */
export function createReady(standing: Standing) {
  const { loadOlder, ...rest } = standing;
  const postsOf = once((posts: PageCopy["posts"]): readonly PostDoc[] => [
    ...posts.values(),
  ]);
  const ai = once(aiOf);
  const olderFrom = once((from: string | null): Ready["older"] =>
    from === null ? undefined : { since: Date.parse(from), load: loadOlder },
  );
  let last: Ready | null = null;

  return (copy: PageCopy, { online, offset, asOf, trouble }: Outer): Ready => {
    const { publication, around, me, here } = copy;
    const older = olderFrom(copy.from);
    const aiState = ai(around);
    const next: Ready = {
      ...{ status: "ready", ...rest, publication, me, here, online, offset },
      rules: publication.rules,
      posts: postsOf(copy.posts),
      hasAi: aiState.key !== null,
      ai: aiState,
      workflowsMissing: around.workflowsMissing,
      workflowsNearby: around.workflowsNearby,
      rolesByMastheadOnly: around.rolesByMastheadOnly,
      driveAddress: around.driveAddress,
      blogAddress: startOf(around.blogAddress),
      // It stands in the same place on the page, and comes first.
      warning: trouble ?? around.warning,
      ...(older && { older }),
      ...(asOf !== null && { asOf }),
    };
    const before = last;
    const keys = Object.keys(next) as (keyof Ready)[];
    const isSame =
      before !== null &&
      keys.length === Object.keys(before).length &&
      keys.every((key) => before[key] === next[key]);
    if (!isSame) last = next;
    return isSame ? before : next;
  };
}
