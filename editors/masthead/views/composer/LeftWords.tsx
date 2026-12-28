/**
 * On every screen: that some words of this person aren't in their post. They
 * are found again where they belong, or here, if that post is gone.
 */
import { hrefOf } from "../../lib/place.js";
import { useMinute, useRoom } from "../../lib/use-newsroom.js";
import { usePlace } from "../../lib/use-place.js";
import { fieldsOf, type Field } from "../../lib/words.js";
import { capital } from "../../lib/time.js";
import { Button, useToaster } from "../../ui/index.js";
import { useDrafts, useUnsaved } from "./drafts.js";
import type { BesideWords } from "./beside.js";
import { DAYS_KEPT } from "../../lib/sign-out.js";
import type { Older } from "./keeper.js";
import { fieldName } from "./naming.js";
import { CopyButton, Excerpt } from "./Notices.js";

export function LeftWords() {
  const { view, id } = usePlace();
  const isOpen = (postId: string) => view === "post" && id === postId;
  const all = useUnsaved();
  const here = all.find(({ postId }) => isOpen(postId));
  // The desk has a row for each that waits for the person.
  const others = all.filter(
    ({ postId, held }) => !isOpen(postId) && (view !== "desk" || held === null),
  );
  return (
    <div role="status">
      {others.length > 0 && (
        <p className="border-l-4 border-mh-red bg-mh-red-wash px-[calc(var(--mh-gutter)-4px)] py-2.5 wrap-anywhere">
          <b className="font-semibold">Some of your words aren’t saved:</b>{" "}
          {others.map(({ postId, title, isGone }, index) => (
            <span key={postId}>
              {index > 0 && ", "}
              <a className="mh-link" href={hrefOf("post", postId)}>
                {title}
              </a>
              {isGone && " (the post is gone)"}
            </span>
          ))}
          .{" "}
          {others.every(({ isKept }) => isKept) ? (
            `They are on this device, also for ${DAYS_KEPT} days after you sign out.`
          ) : (
            <b className="font-semibold">
              This device can’t keep them: open the post and copy them before
              you close this page or sign out.
            </b>
          )}
        </p>
      )}
      {here?.isGone &&
        here.copies.map((one) => (
          <Gone key={one.key} title={here.title} copy={one} />
        ))}
      {here?.isGone && here.beside.length > 0 && (
        <GoneBeside title={here.title} notes={here.beside} />
      )}
    </div>
  );
}

/** What somebody wrote for a post that isn't there any more. */
function Gone({ title, copy }: { title: string; copy: Older }) {
  const room = useRoom();
  const now = useMinute();
  const { say } = useToaster();
  const drafts = useDrafts();
  const { mine, leftovers, at } = copy.kept;
  const texts: { field: Field; text: string }[] = [
    ...fieldsOf(mine).map((field) => ({ field, text: mine[field] ?? "" })),
    ...leftovers,
  ].filter(({ text }) => text.trim() !== "");
  return (
    <section
      aria-label="Your words for it"
      className="grid max-h-[50vh] gap-3 overflow-y-auto border-l-4 border-mh-red bg-mh-red-wash px-[calc(var(--mh-gutter)-4px)] py-3 wrap-anywhere"
    >
      <p>
        <b className="font-semibold">“{title}” isn’t here any more,</b> but this
        device still has what you wrote for it {room.times.when(at, now)}, and
        nobody else does. Copy what you need:
      </p>
      {texts.map(({ field, text }) => (
        <div key={`${field} ${text}`}>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-mh-sm text-mh-ink-soft">
              {capital(fieldName(field, room))}
            </span>
            <CopyButton text={text} />
          </div>
          <Excerpt text={text} />
        </div>
      ))}
      <div>
        <Button
          look="quiet"
          onClick={() =>
            say({
              text: `Your words for “${title}” are thrown away.`,
              undo: drafts.forget(copy),
            })
          }
        >
          Throw them away
        </Button>
      </div>
    </section>
  );
}

/** Notes and answers that somebody had begun beside such a post. */
function GoneBeside({
  title,
  notes,
}: {
  title: string;
  notes: readonly BesideWords[];
}) {
  return (
    <section
      aria-label="What you wrote beside it"
      className="grid max-h-[50vh] gap-3 overflow-y-auto border-l-4 border-mh-red bg-mh-red-wash px-[calc(var(--mh-gutter)-4px)] py-3 wrap-anywhere"
    >
      <p>
        <b className="font-semibold">“{title}” isn’t here any more,</b> and this
        note beside it was never sent. Copy what you need:
      </p>
      {notes.map(({ key, text, forget }) => (
        <div key={key}>
          <Excerpt text={text} />
          <div className="mt-2 flex flex-wrap gap-2">
            <CopyButton text={text} />
            <Button look="quiet" onClick={forget}>
              Throw it away
            </Button>
          </div>
        </div>
      ))}
    </section>
  );
}
