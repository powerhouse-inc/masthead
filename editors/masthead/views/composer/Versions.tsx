/** Words that couldn't be saved, beside what the post has in their place. */
import { capital } from "../../lib/time.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { fieldName } from "./naming.js";
import type { Version } from "./open-drafts.js";

const Text = ({ label, text }: { label: string; text: string }) => (
  <div className="min-w-0 border-l-4 border-mh-pencil-line pl-3">
    <dt className="text-mh-sm text-mh-ink-soft">{label}</dt>
    <dd className="max-h-40 max-w-[68ch] overflow-y-auto text-mh-sm whitespace-pre-line">
      {text.trim() === "" ? <i>Nothing</i> : text}
    </dd>
  </div>
);

export function Versions({ versions }: { versions: readonly Version[] }) {
  const room = useRoom();
  return versions.map(({ field, mine, theirs }) => (
    <section
      key={`${field} ${mine}`}
      aria-label={capital(fieldName(field, room))}
      className="mt-3 wrap-anywhere"
    >
      <h4 className="font-semibold">{capital(fieldName(field, room))}</h4>
      <dl className="mt-1 grid gap-2">
        <Text label="Yours, not saved" text={mine} />
        {theirs !== null && <Text label="In the post now" text={theirs} />}
      </dl>
    </section>
  ));
}
