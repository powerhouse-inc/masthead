/**
 * Undo in the settings. It takes back what one has changed oneself, and never
 * what another admin has set since. So it looks at the publication as it is at
 * the moment of the press.
 */
import type { Action } from "document-model";
import { approvalState } from "../../../document-models/post/approval.js";
import { after } from "./after.js";
import { verdictsChanged, type Line } from "./consequences.js";
import type {
  Answering,
  PostDoc,
  PublicationState,
  Ready,
  Snapshot,
} from "./newsroom.js";
import { samePlaces } from "./presets.js";
import { refusalOf } from "./refusals.js";
import { roomOf } from "./room.js";

const refused = (code: "REFUSED" | "CANCELLED", message: string) =>
  ({ ok: false, error: { code, message } }) as const;

export interface SettingBack {
  /** Whether it is still as one has set it. */
  isMine: (now: PublicationState) => boolean;
  /** What to say if it isn't. */
  stays: string;
  /** Where it can touch approvals: the same change, to be tried first. */
  step?: (now: PublicationState) => Action;
  back: (now: PublicationState) => Answering<unknown>;
}

export function settingBack({
  latest,
  isMine,
  stays,
  step,
  isWanted,
  back,
}: SettingBack & {
  latest: () => Snapshot;
  /** Names the posts whose approval it concerns, and asks. */
  isWanted?: (lines: readonly Line[]) => Promise<boolean>;
}): () => Answering<unknown> {
  return async () => {
    /** The posts that somebody has said yes to, and what becomes of them. */
    let told = "";
    for (;;) {
      const now = latest();
      if (now.status !== "ready") {
        return { ok: false, error: refusalOf({ code: "SIGNED_OUT" }) };
      }
      const { state } = now.publication;
      if (!isMine(state)) return refused("REFUSED", stays);
      const lines = step ? approvalsAfter(now, step(state)) : [];
      const says = JSON.stringify(
        lines.map(({ post, text }) => [post.id, text]),
      );
      // A colleague can approve another post while one thinks.
      if (lines.length === 0 || !isWanted || says === told) return back(state);
      if (!(await isWanted(lines))) {
        return refused("CANCELLED", "It stays as it is.");
      }
      told = says;
    }
  };
}

/**
 * The posts that would lose or get their approval by this, that would need one
 * from more people than now, or that nobody could approve any more. Who else can
 * approve one is no reason for a question.
 */
function approvalsAfter(ready: Ready, step: Action): Line[] {
  const end = after(ready, step);
  if (!end.ok) return [];
  const [now, then] = [roomOf(ready).rules, end.room.rules];
  const needsMore = ({ state }: PostDoc) =>
    approvalState(state, then).missing > approvalState(state, now).missing;
  return verdictsChanged(ready.posts, roomOf(ready), end.room).filter(
    ({ isWorse, post }) =>
      isWorse || post.state.status === "APPROVED" || needsMore(post),
  );
}

export const RULES_STAY =
  "Somebody has changed the review rules since, so they stay as they are.";

type Rules = Pick<PublicationState, "requiredApprovals" | "allowSelfApproval">;

/**
 * Both rules are saved together, and each has its own way back. Ends in the
 * rules to save, or in null if somebody has changed the same rule again.
 */
export const rulesBack =
  (was: Rules, made: Rules) =>
  (now: Rules): Rules | null => {
    const isMine = <K extends keyof Rules>(key: K) => was[key] !== made[key];
    const isAsMade = (["requiredApprovals", "allowSelfApproval"] as const)
      .filter(isMine)
      .every((key) => now[key] === made[key]);
    if (!isAsMade) return null;
    return {
      requiredApprovals: isMine("requiredApprovals")
        ? was.requiredApprovals
        : now.requiredApprovals,
      allowSelfApproval: isMine("allowSelfApproval")
        ? was.allowSelfApproval
        : now.allowSelfApproval,
    };
  };

export const roleIn = (members: PublicationState["members"], id: string) =>
  members.find((one) => one.id === id)?.role;
export const roleStays = (name: string) =>
  `Somebody has changed the role of ${name} since, so it stays as it is.`;

/** Whether a preset is still as it was made, and nothing builds on it. */
export const samePreset = (
  { presets, slots }: Pick<PublicationState, "presets" | "slots">,
  made: Pick<
    PublicationState["presets"][number],
    "id" | "name" | "destinations"
  >,
): boolean =>
  !slots.some(({ presetId }) => presetId === made.id) &&
  presets.some(
    ({ id, name, destinations }) =>
      id === made.id &&
      name === made.name &&
      samePlaces(destinations, made.destinations),
  );
