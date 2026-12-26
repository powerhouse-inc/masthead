/** Above the text: where the post stands, whether it is saved, who is here. */
import type { ReactNode } from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { missedSlotOf, standing, STATUS_NAMES } from "../../lib/standing.js";
import { capital, joined } from "../../lib/time.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { StatusMark } from "../../ui/index.js";
import { isStuck, type Draft, type Saving } from "./draft.js";

export function Head({
  post,
  saving,
  news,
  children,
}: {
  draft: Draft;
  post: PostDoc;
  saving: Saving;
  /** What others have changed. */
  news: ReactNode;
  /** The next step and the slot. */
  children: ReactNode;
}) {
  const room = useRoom();
  const isMissed = missedSlotOf(post.state, room.rules) !== null;
  const { text, urgent } = standing(post.state, room);
  const status = isMissed ? "MISSED" : post.state.status;
  return (
    <header className="flex min-h-9.5 flex-wrap items-center gap-x-4 gap-y-2">
      <StatusMark status={status} />
      {/* The status alone says enough in most cases. */}
      {!isMissed &&
        text !== STATUS_NAMES[post.state.status] &&
        (urgent ? (
          <b className="font-semibold text-mh-red">{text}</b>
        ) : (
          <span className="text-mh-ink-soft">{text}</span>
        ))}
      <SavingSays saving={saving} />
      <Present postId={post.id} />
      {news}
      <div className="mh-cx-next ml-auto flex flex-wrap items-center gap-2">
        {children}
      </div>
    </header>
  );
}

/** In a word. What there is to say or to decide about it is in the state line. */
function SavingSays({ saving }: { saving: Saving }) {
  if (isStuck(saving)) {
    return (
      <b className="text-mh-sm font-semibold text-mh-red">
        {saving.is === "unsaved" ? "Not saved" : "Not saved yet"}
      </b>
    );
  }
  // Said all the time, so not read out.
  return (
    <span className="min-w-12 text-mh-sm text-mh-ink-soft">
      {saving.is === "saved" ? "Saved" : "Saving"}
    </span>
  );
}

/** Who else has it open now. */
function Present({ postId }: { postId: string }) {
  const { here } = useReady();
  const room = useRoom();
  const others = here.filter(
    (one) => one.postId === postId && one.personId !== room.me.id,
  );
  if (others.length === 0) return null;
  const of = (isWriting: boolean) => {
    const ids = others.filter((one) => one.isWriting === isWriting);
    return [...new Set(ids.map((one) => room.shortName(one.personId)))];
  };
  const [writing, reading] = [of(true), of(false)];
  const says = [
    writing.length > 0 &&
      `${joined(writing)} ${writing.length > 1 ? "are" : "is"} writing here`,
    reading.length > 0 &&
      `${joined(reading)} ${reading.length > 1 ? "have" : "has"} it open`,
  ].filter((part) => part !== false);
  return (
    <span role="status" className="flex items-center gap-1.5 text-mh-sm">
      <i className="mh-present" aria-hidden="true" />
      {capital(says.join(", "))}
    </span>
  );
}
