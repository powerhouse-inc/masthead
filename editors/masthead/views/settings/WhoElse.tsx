/** For admins: who can read or change things past the list of members. */
import { curly } from "../../lib/time.js";
import { useReady } from "../../lib/use-newsroom.js";

export function WhoElse() {
  const { warning, workflowsNearby, rolesByMastheadOnly } = useReady();
  if (warning === null && !workflowsNearby && !rolesByMastheadOnly) return null;
  return (
    <div className="mh-notes max-w-[80ch]" data-look="red">
      {warning !== null && <p>{curly(warning)}</p>}
      {rolesByMastheadOnly && (
        <p>
          Roles are checked by Masthead here, and not by your workspace itself.
        </p>
      )}
      {workflowsNearby && (
        <>
          <p>
            People outside your team may be able to read your drafts: anyone who
            can create workflows in this workspace.
          </p>
          {/* The same as docs/who-can-read-drafts.md. */}
          <details className="mh-more">
            <summary>What this means</summary>
            <div className="mt-2 grid gap-1.75 text-mh-sm">
              <p>
                Workflows run in the same workspace. A workflow can be started
                by every change to every document, and nothing asks whether its
                owner may read that document.
              </p>
              <p>
                So they can read drafts, comments and settings. They can’t
                publish anything here, and they can’t read the keys of your
                channels or of the AI.
              </p>
              <p>
                If they aren’t to read them, ask whoever looks after your
                workspace to let fewer people sign in, or to give Masthead a
                workspace of its own.
              </p>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
