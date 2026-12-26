/** A file before it is in the post: what it shows, then on its way. */
import { useId, type FormEvent } from "react";
import { wordsOf } from "../../lib/use-newsroom.js";
import { Button, Field, useToaster } from "../../ui/index.js";
import { useAskFirst } from "./AskFirst.js";
import type { Upload, Uploads } from "./uploads.js";

export function UploadCard({
  upload: { id, file, address, alt, isAi, isCover, state, part, why },
  uploads,
  title,
  hasCover,
}: {
  upload: Upload;
  uploads: Uploads;
  /** The post's, quoted. */
  title: string;
  /** The post has a cover, and the file isn't for a place of its own. */
  hasCover: boolean;
}) {
  const box = useId();
  const ask = useAskFirst();
  const { say } = useToaster();
  const isSending = state === "sending";
  const isVideo = file.type.startsWith("video/");
  const noun = isVideo ? "video" : "image";
  async function send() {
    const added = await uploads.send(id);
    if (!added?.unused) return;
    const text = `The ${noun} is in ${title}, but not used yet. ${wordsOf(added.unused)}`;
    say({ text, isRefusal: true });
  }
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    ask(() => void send());
  }
  return (
    <form
      className="mh-pic border-[1.5px] border-mh-pencil-line bg-mh-wash p-3"
      onSubmit={onSubmit}
      aria-label={`New ${noun}`}
    >
      {isVideo ? (
        <video className="mh-media" src={address} muted />
      ) : (
        <img className="mh-media" src={address} alt="" />
      )}
      <div className="grid min-w-0 content-start gap-3">
        <Field
          label={`What does the ${noun} show?`}
          placeholder="For people who can’t see it"
          hint={file.name}
          value={alt}
          autoFocus
          onChange={({ target }) => uploads.describe(id, { alt: target.value })}
        />
        {isSending ? (
          <div className="flex items-center gap-3">
            <progress
              className="mh-progress"
              value={part}
              aria-label="Upload"
            />
            <span className="text-mh-sm tabular-nums">
              {Math.round(part * 100)}%
            </span>
          </div>
        ) : (
          <div className="grid gap-2">
            <label htmlFor={box} className="flex items-center gap-2">
              <input
                id={box}
                type="checkbox"
                className="size-4.5 accent-(--mh-ink)"
                checked={isAi}
                onChange={({ target }) =>
                  uploads.describe(id, { isAi: target.checked })
                }
              />
              It was made with AI
            </label>
            {hasCover && (
              <label htmlFor={`${box}c`} className="flex items-center gap-2">
                <input
                  id={`${box}c`}
                  type="checkbox"
                  className="size-4.5 accent-(--mh-ink)"
                  checked={isCover}
                  onChange={({ target }) =>
                    uploads.describe(id, { isCover: target.checked })
                  }
                />
                Make it the cover, instead of the one that is there
              </label>
            )}
          </div>
        )}
        {why && (
          <p role="alert" className="font-semibold text-mh-red">
            {wordsOf(why)} The file is still here.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {!isSending && (
            <Button look="solid" type="submit">
              {why ? "Try again" : "Add it"}
            </Button>
          )}
          <Button onClick={() => uploads.cancel(id)}>Cancel</Button>
        </div>
      </div>
    </form>
  );
}
