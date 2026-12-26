/** Whose key pays for the AI. A key of one's own is typed once. */
import { useState, type FormEvent } from "react";
import { useAct, useReady, wordsOf } from "../../lib/use-newsroom.js";
import { Button, Dialog, Field } from "../../ui/index.js";
import { useMayChange } from "./use-may.js";

const WHOSE = {
  PUBLICATION:
    "The AI runs on a key of your own. Only your budget counts, and OpenRouter bills you.",
  SWITCHBOARD:
    "The AI runs on the key of this Switchboard, whose own monthly budget counts as well.",
} as const;

export function AiKey() {
  const { ai, actions } = useReady();
  const mayChange = useMayChange();
  const { act, isBusy } = useAct();
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRemoving, setRemoving] = useState(false);
  const isOwn = ai.key === "PUBLICATION";

  const stop = () => {
    setTyped(null);
    setError(null);
  };
  function save(event: FormEvent) {
    event.preventDefault();
    const key = typed?.trim() ?? "";
    if (key === "") {
      setError("Paste the key first. It starts with sk-or-.");
      return;
    }
    void act(() => actions.saveAiKey(key), {
      done: "The key works and is saved. The AI runs on it from now on.",
      refused: (refusal) => setError(wordsOf(refusal)),
    }).then(({ ok }) => ok && stop());
  }

  return (
    <div className="grid max-w-160 gap-3">
      <h3 className="mh-hl text-mh-h-md">Key</h3>
      {ai.key !== null && <p>{WHOSE[ai.key]}</p>}
      {mayChange && typed === null && (
        <div className="flex flex-wrap items-start gap-2">
          <Button why={ai.ownKeyMissing} onClick={() => setTyped("")}>
            {isOwn ? "Use another key" : "Use a key of your own"}
          </Button>
          {isOwn && (
            <Button look="quiet" onClick={() => setRemoving(true)}>
              Remove it
            </Button>
          )}
        </div>
      )}
      {typed !== null && (
        <form className="grid gap-3" noValidate onSubmit={save}>
          <Field
            label="Key of OpenRouter"
            type="password"
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            data-bwignore
            autoFocus
            value={typed}
            error={error}
            hint={
              <>
                Sign in at{" "}
                <a
                  className="mh-link"
                  href="https://openrouter.ai/settings/keys"
                  target="_blank"
                  rel="noreferrer"
                >
                  openrouter.ai/settings/keys
                </a>
                , press Create, set a limit for it, and copy it. Masthead tries
                it without any cost and stores it encrypted. Nobody can read it
                again, you included.
              </>
            }
            onChange={(event) => {
              setTyped(event.target.value);
              setError(null);
            }}
          />
          <div className="flex gap-2">
            <Button
              look="solid"
              type="submit"
              busy={isBusy}
              busyLabel="Trying it"
            >
              Save the key
            </Button>
            <Button onClick={stop}>Cancel</Button>
          </div>
        </form>
      )}
      {isRemoving && (
        <Dialog title="Remove your key?" onClose={() => setRemoving(false)}>
          <div className="grid gap-4">
            <p>
              Masthead deletes it. The AI then runs on this Switchboard’s key,
              if it has one. Otherwise there is no AI until somebody saves a key
              again. Texts and images that are in posts stay.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                look="solid"
                busy={isBusy}
                onClick={() =>
                  void act(() => actions.removeAiKey(), {
                    done: "Your key is deleted.",
                  }).then(() => setRemoving(false))
                }
              >
                Remove it
              </Button>
              <Button onClick={() => setRemoving(false)}>Cancel</Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
