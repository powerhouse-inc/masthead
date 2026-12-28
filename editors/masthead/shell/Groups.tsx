/** What the person is writing, and what goes out next. Both fold. */
import { memo, useId, useMemo, type ReactNode } from "react";
import { hrefOfBoard, PLAIN_VIEW } from "../lib/board-view.js";
import { hrefOf } from "../lib/place.js";
import type { RunItem } from "../lib/runsheet.js";
import {
  DRAFTS,
  draftsOf,
  NEXT,
  runLook,
  runState,
  runTime,
  runTitle,
  type Group as GroupName,
} from "../lib/sidebar.js";
import { titleOf } from "../lib/standing.js";
import { toggleGroup, useFolded } from "../lib/use-folded.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { usePlace } from "../lib/use-place.js";
import { useRun } from "../lib/use-run.js";
import { Icon, StatusMark } from "../ui/index.js";
import { useUnsaved } from "../views/composer/drafts.js";

/**
 * One without anything in it isn't there: the screens say what to do then. The
 * drafts come first, as the strip and the Desk show the run sheet already.
 */
export function Groups() {
  // Drawn again every second, so all the rest is in the list.
  const { items } = useRun();
  return (
    <>
      <Drafts />
      <GoingOut items={items} />
    </>
  );
}

function Group({
  name,
  title,
  children,
}: {
  name: GroupName;
  title: string;
  children: ReactNode;
}) {
  const isFolded = useFolded().has(name);
  const list = useId();
  return (
    <section className="mh-group">
      <h2>
        <button
          type="button"
          aria-expanded={!isFolded}
          aria-controls={isFolded ? undefined : list}
          onClick={() => toggleGroup(name)}
        >
          <Icon name="down" />
          {title}
        </button>
      </h2>
      {!isFolded && <div id={list}>{children}</div>}
    </section>
  );
}

function useOpenPost(): string | null {
  const { view, id } = usePlace();
  return view === "post" ? id : null;
}

const GoingOut = memo(function GoingOut({
  items,
}: {
  items: readonly RunItem[];
}) {
  const room = useRoom();
  const now = useMinute();
  const open = useOpenPost();
  if (items.length === 0) return null;
  return (
    <Group name="next" title="Going out next">
      <ol className="mh-goingout">
        {items.slice(0, NEXT).map((item) => (
          <li key={item.key} data-look={runLook(item)}>
            <a
              className="mh-item"
              href={hrefOf("post", item.post.id)}
              aria-current={item.post.id === open ? "page" : undefined}
            >
              <b dir="auto">{runTitle(item, room)}</b>
              <span>
                {runTime(item, now, room)}. {runState(item, room)}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </Group>
  );
});

const Drafts = memo(function Drafts() {
  const { posts, me } = useReady();
  const open = useOpenPost();
  const unsaved = useUnsaved();
  const mine = useMemo(() => draftsOf(posts, me.id), [posts, me.id]);
  if (mine.length === 0) return null;
  return (
    <Group name="drafts" title="Your drafts">
      <ul>
        {mine.slice(0, DRAFTS).map((post) => (
          <li key={post.id}>
            <a
              className="mh-item"
              href={hrefOf("post", post.id)}
              aria-current={post.id === open ? "page" : undefined}
            >
              <StatusMark status={post.state.status} bare />
              <b dir="auto">{titleOf(post)}</b>
              {unsaved.some(({ postId }) => postId === post.id) && (
                <span className="mh-item-red">Not saved yet</span>
              )}
            </a>
          </li>
        ))}
      </ul>
      <a
        className="mh-link mh-group-all"
        href={hrefOfBoard({ ...PLAIN_VIEW, person: me.id })}
      >
        All on the Board
      </a>
    </Group>
  );
});
