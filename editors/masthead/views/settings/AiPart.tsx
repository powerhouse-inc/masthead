/** Which models write and draw, what that costs, and on whose key. */
import { useReady } from "../../lib/use-newsroom.js";
import { AiKey } from "./AiKey.js";
import { AiModels } from "./AiModels.js";
import { AiSpent } from "./AiSpent.js";
import { Part } from "./Part.js";
import { useMayChange } from "./use-may.js";

const ADD_ONE =
  "AI needs an OpenRouter key. Add yours below, or ask whoever looks after your workspace to set one up for everybody.";

export function AiPart() {
  const { ai } = useReady();
  const mayChange = useMayChange();
  /** All that is missing is a key, and the button for it is right below. */
  const canAdd = mayChange && ai.key === null && ai.ownKeyMissing === null;
  return (
    <Part
      id="ai"
      title="AI"
      about="It suggests, and people decide: nothing it writes gets into a post by itself, and nothing goes out without an approval."
    >
      {ai.missing !== null && (
        <div className="mh-notes max-w-160">
          <p className="font-semibold">There is no AI here yet.</p>
          <p>{canAdd ? ADD_ONE : ai.missing}</p>
        </div>
      )}
      {ai.key !== null && <AiModels />}
      {/* The server tells only admins about money. */}
      {ai.key !== null && mayChange && <AiSpent key={ai.key} />}
      <AiKey />
    </Part>
  );
}
