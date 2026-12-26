/** The posts that hang from the line, and the ruler between them. */
import { rulerOf, type Line } from "../../lib/line.js";
import { hrefOf } from "../../lib/place.js";
import type { RunItem } from "../../lib/runsheet.js";
import { useRoom } from "../../lib/use-newsroom.js";
import type { Leaving } from "../../lib/use-run.js";
import { glideTo, rem } from "../../lib/use-width.js";
import { PostCard, TeaserCard } from "../../ui/index.js";

const WIDEST = 292;
const GAP = 12;
/** Up to here a post's stem would cut through "Now, 09:18". */
const NOW_LABEL = 74;

const Card = ({ item }: { item: RunItem }) =>
  item.kind === "teaser" ? (
    <TeaserCard item={item} />
  ) : (
    <PostCard post={item.post} at={item.at} />
  );

/** As narrow as the least distance on the line allows. */
const LEAVING = 194;

const LeavingCard = ({
  leaving: { post, at, isGone },
}: {
  leaving: Leaving;
}) => <PostCard post={post} at={at} leaves={isGone ? "gone" : "now"} />;

export function Hanging({
  items,
  places,
  line,
  now,
  leaving,
}: {
  items: readonly RunItem[];
  /** Where each of them hangs. */
  places: readonly number[];
  line: Line;
  now: number;
  leaving: Leaving | null;
}) {
  const { times } = useRoom();
  const widthOf = (index: number) => {
    const next = places.at(index + 1);
    const room =
      next === undefined
        ? line.width - places[index]
        : next - places[index] - GAP;
    return Math.min(WIDEST, room);
  };
  return (
    <div className="relative px-(--mh-gutter)">
      <div className="mh-ruler" aria-hidden="true">
        {line.places[0] >= NOW_LABEL && (
          <span className="mh-tick" data-now>
            Now, {times.clock(now)}
          </span>
        )}
        {rulerOf(line, times, now).map(({ at, x, label, isDay }) => (
          <span
            key={at}
            className="mh-tick mh-moves"
            data-day={isDay || undefined}
            data-bare={label === null || undefined}
            style={glideTo(x)}
          >
            {label}
          </span>
        ))}
      </div>
      <ol className="mh-hanging">
        {leaving && (
          <li
            // As it was called on the line, so it is the same card.
            key={leaving.post.id}
            className="mh-moves"
            data-sure
            data-gone={leaving.isGone || undefined}
            style={{ ...glideTo(0), width: rem(LEAVING) }}
          >
            <LeavingCard leaving={leaving} />
          </li>
        )}
        {items.map((item, index) => (
          <li
            key={item.key}
            className="mh-moves"
            data-sure={item.isSure || undefined}
            style={{
              ...glideTo(places[index]),
              width: rem(widthOf(index)),
            }}
          >
            <Card item={item} />
          </li>
        ))}
      </ol>
    </div>
  );
}

const ON_PHONES = 3;

/** On a phone the line turns down, and the first three posts hang beside it. */
export function HangingDown({
  items,
  leaving,
}: {
  items: readonly RunItem[];
  leaving: Leaving | null;
}) {
  const more = items.length - ON_PHONES;
  return (
    <ol className="mh-down">
      {leaving && (
        <li
          key={leaving.post.id}
          data-sure
          data-gone={leaving.isGone || undefined}
        >
          <LeavingCard leaving={leaving} />
        </li>
      )}
      {items.slice(0, ON_PHONES).map((item) => (
        <li key={item.key} data-sure={item.isSure || undefined}>
          <Card item={item} />
        </li>
      ))}
      {more > 0 && (
        <li data-rest>
          <a className="mh-link" href={hrefOf("calendar")}>
            {more} more in the calendar
          </a>
        </li>
      )}
    </ol>
  );
}
