/** Whose key pays for the AI. A key of one's own is typed once. */
import { useState, type FormEvent } from "react";
import { useAct, useReady, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Dialog, SecretField } from "../../ui/index.js";
import { useMayChange } from "./use-may.js";

const WHOSE = {
  PUBLICATION:
    "The AI runs on a key of your own. Only your budget counts, and OpenRouter bills you.",
  SWITCHBOARD:
    "The AI runs on the key of this Switchboard, whose own monthly budget counts as well.",
} as const;

export function AiKey() {
  const { ai } = useReady();
  const mayChange = useMayChange();
  return (
    <div className="grid max-w-160 gap-3">
      <h3 className="mh-hl text-mh-h-md">Key</h3>
      {ai.key !== null && <p>{WHOSE[ai.key]}</p>}
      {/* What is typed goes with the right to save it. */}
      {mayChange && <OwnKey />}
    </div>
  );
}

function OwnKey() {
  const { ai } = useReady();
  const [open, setOpen] = useState<"save" | "remove" | null>(null);
  const isOwn = ai.key === "PUBLICATION";
  const close = () => setOpen(null);
  if (open === "save") return <SaveKey onEnd={close} />;
  return (
    <div className="flex flex-wrap items-start gap-2">
      <Button why={ai.ownKeyMissing} onClick={() => setOpen("save")}>
        {isOwn ? "Use another key" : "Use a key of your own"}
      </Button>
      {isOwn && (
        <Button look="quiet" onClick={() => setOpen("remove")}>
          Remove it
        </Button>
      )}
      {open === "remove" && <RemoveKey onEnd={close} />}
    </div>
  );
}

/** Videos that OpenRouter only hands out to the key that ordered them. */
function VideosLost({ count }: { count: number | null }) {
  if (!count) return null;
  return (
    <p className="mh-notes" data-look="red">
      {count === 1
        ? "One video that is being made can’t be fetched after this. It still counts"
        : `${count} videos that are being made can’t be fetched after this. They still count`}{" "}
      toward the budget.
    </p>
  );
}

function SaveKey({ onEnd }: { onEnd: () => void }) {
  const { ai, actions } = useReady();
  const { act, isBusy } = useAct();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  function save(event: FormEvent) {
    event.preventDefault();
    if (typed.trim() === "") {
      setError("Paste the key first. It starts with sk-or-.");
      return;
    }
    void act(() => actions.saveAiKey(typed.trim()), {
      done: "The key works and is saved. The AI runs on it from now on.",
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && onEnd());
  }
  return (
    <form className="grid gap-4" noValidate onSubmit={save}>
      <ol className="mh-steps">
        <li>
          <span>
            Sign in at{" "}
            <a
              className="mh-link"
              href="https://openrouter.ai/settings/keys"
              target="_blank"
              rel="noreferrer"
            >
              openrouter.ai/settings/keys
            </a>{" "}
            and press Create.
          </span>
        </li>
        <li>
          <span>
            Give the key a limit, so that it can’t cost more than that.
          </span>
        </li>
        <li>
          <span>Copy the key and paste it here.</span>
        </li>
      </ol>
      <SecretField
        label="Key of OpenRouter"
        hint="Masthead tries it without any cost and stores it encrypted. Nobody can read it again, you included."
        error={error}
        autoFocus
        onChange={(value) => {
          setTyped(value);
          setError(null);
        }}
      />
      <VideosLost count={ai.videosLostOnNewKey} />
      <div className="flex gap-2">
        <Button look="solid" type="submit" busy={isBusy} busyLabel="Trying it">
          Save the key
        </Button>
        <Button onClick={onEnd}>Cancel</Button>
      </div>
    </form>
  );
}

function RemoveKey({ onEnd }: { onEnd: () => void }) {
  const { ai, actions } = useReady();
  const { act, isBusy } = useAct();
  return (
    <Dialog title="Remove your key?" onClose={onEnd}>
      <div className="grid gap-4">
        <p>
          Masthead deletes it. The AI then runs on this Switchboard’s key, if it
          has one. Otherwise there is no AI until somebody saves a key again.
          Texts and images that are in posts stay.
        </p>
        <VideosLost count={ai.videosLostOnKeyRemoval} />
        <div className="flex flex-wrap gap-2">
          <Button
            look="solid"
            busy={isBusy}
            onClick={() =>
              void act(() => actions.removeAiKey(), {
                done: "Your key is deleted.",
              }).then(onEnd)
            }
          >
            Remove it
          </Button>
          <Button onClick={onEnd}>Cancel</Button>
        </div>
      </div>
    </Dialog>
  );
}
