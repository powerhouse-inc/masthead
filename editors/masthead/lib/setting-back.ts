/**
 * Undo in the settings. It takes back what one has changed oneself, and never
 * what another admin has set since. So it looks at the publication as it is at
 * the moment of the press.
 */
import type { Answering, PublicationState, Snapshot } from "./newsroom.js";
import { samePlaces } from "./presets.js";
import { refusalOf } from "./refusals.js";

export function settingBack({
  latest,
  isMine,
  stays,
  back,
}: {
  latest: () => Snapshot;
  /** Whether it is still as one has set it. */
  isMine: (now: PublicationState) => boolean;
  /** What to say if it isn't. */
  stays: string;
  back: (now: PublicationState) => Answering<unknown>;
}): () => Answering<unknown> {
  return async () => {
    const now = latest();
    if (now.status !== "ready") {
      return { ok: false, error: refusalOf({ code: "SIGNED_OUT" }) };
    }
    const { state } = now.publication;
    return isMine(state)
      ? back(state)
      : { ok: false, error: { code: "REFUSED", message: stays } };
  };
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
