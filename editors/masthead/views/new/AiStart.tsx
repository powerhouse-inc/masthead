/**
 * The card for a draft by the AI. Task 18c gives it something to do: until then
 * `whyNoDraft` always has a reason, and the card can't be chosen. Once it is
 * null, the card is like the others: `start` becomes "ai", the brief is asked
 * for below it, and `make` in `use-draft.ts` makes the post with that brief.
 */
import { can } from "../../../../lib/roles.js";
import type { Ready } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import { adminsOf, type Room } from "../../lib/room.js";

/** What is missing for a draft by the AI, or null if nothing is. */
export function whyNoDraft({ hasAi }: Ready, room: Room): string | null {
  if (hasAi) {
    return "This part isn’t built yet. Until then, start from a brief.";
  }
  return can(room.me.role, "manageSettings", false)
    ? "The AI has no key yet. Add one in the settings."
    : `The AI has no key yet. Ask ${adminsOf(room)} to add one in the settings.`;
}

export function AiAbout({ why, room }: { why: string | null; room: Room }) {
  const isAdmin = can(room.me.role, "manageSettings", false);
  return (
    <>
      <small>
        From your brief. You read its draft first, and nothing is in the post
        until you take it.
      </small>
      {why !== null && (
        <small className="mt-1 font-semibold">
          {why}{" "}
          {isAdmin && why.includes("settings") && (
            <a className="mh-link" href={hrefOf("settings", "ai")}>
              Open the settings
            </a>
          )}
        </small>
      )}
    </>
  );
}
