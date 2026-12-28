/** The card for a draft by the AI: the brief, and then the post asks for it. */
import { can } from "../../../../lib/roles.js";
import { whyNoAi } from "../../lib/ai-says.js";
import type { Ready } from "../../lib/newsroom.js";
import { hrefOf } from "../../lib/place.js";
import type { Room } from "../../lib/room.js";

/** What is missing for a draft by the AI, or null if nothing is. */
export const whyNoDraft = (ready: Ready, room: Room): string | null =>
  whyNoAi(ready, room, "text");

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
