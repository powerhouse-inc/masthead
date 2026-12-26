/** Every place a post can go to: what is on, what needs a person, and the rest. */
import { useCallback, useMemo, useState } from "react";
import { can } from "../../../../lib/roles.js";
import { hrefOf, type Place } from "../../lib/place.js";
import { adminsOf } from "../../lib/room.js";
import { joined } from "../../lib/time.js";
import { turnTo } from "../../lib/use-place.js";
import { useReady, useRoom } from "../../lib/use-newsroom.js";
import { Button, EmptyState, Field, Icon } from "../../ui/index.js";
import { CellRow } from "./CellRow.js";
import { ChannelPanel } from "./ChannelPanel.js";
import {
  CATEGORIES,
  countOf,
  galleryOf,
  type Category,
  type Shown,
} from "./gallery.js";

const ALL: Shown = { category: "all", query: "" };

export function Integrations({ place: { id, detail } }: { place: Place }) {
  const { modules, workflowsMissing } = useReady();
  const room = useRoom();
  const [shown, setShown] = useState(ALL);
  const groups = useMemo(
    () => galleryOf(modules, room, shown),
    [modules, room, shown],
  );
  const mayChange = can(room.me.role, "manageChannels", false);

  // Each address has a panel of its own. Only one that has made a channel goes
  // on under that channel's address, with all that was typed.
  const here = `${id} ${detail}`;
  const [made, setMade] = useState<string | null>(null);
  const [panel, setPanel] = useState({ place: here, key: 0 });
  if (panel.place !== here) {
    const goesOn = made === here;
    setPanel({ place: here, key: goesOn ? panel.key : panel.key + 1 });
    if (goesOn) setMade(null);
  }
  const follow = useCallback((channelId: string) => {
    setMade(`${channelId} null`);
    // In place of the old address: going back there would make another one.
    turnTo(hrefOf("integrations", channelId));
  }, []);
  return (
    <div className="px-(--mh-gutter) pt-6 pb-20">
      <header className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-3">
        <h1 className="font-mh-head text-mh-h-xl leading-none">Integrations</h1>
        <Summary />
        <Find shown={shown} onChange={setShown} />
      </header>
      {!mayChange && (
        <p className="mb-5 max-w-[70ch]">
          Only an admin can switch these or connect them. Ask {adminsOf(room)}.
        </p>
      )}
      {workflowsMissing !== null && (
        <div className="mh-notes mb-6 max-w-[80ch]" data-look="red">
          <p className="font-semibold">
            Right now, posts can only go to the blog and to places where people
            publish by hand.
          </p>
          <p>{workflowsMissing}</p>
        </div>
      )}
      {groups.map(({ id, name, about, cells }) => (
        <section key={id} className="mh-part" aria-labelledby={`part-${id}`}>
          <div>
            <h2 id={`part-${id}`} className="mh-hl text-mh-h-md">
              {name}
            </h2>
            <p className="mt-1 text-mh-sm text-mh-ink-soft">{about}</p>
          </div>
          <ul className="mh-cells">
            {cells.map((cell) => (
              <CellRow key={cell.key} cell={cell} />
            ))}
          </ul>
        </section>
      ))}
      {groups.length === 0 && (
        <Nothing query={shown.query} onAll={() => setShown(ALL)} />
      )}
      {id !== null && (
        <ChannelPanel
          key={panel.key}
          id={id}
          isAnother={detail === "another"}
          onMade={follow}
        />
      )}
    </div>
  );
}

function Summary() {
  const { modules } = useReady();
  const room = useRoom();
  const { ready, all, trouble } = countOf(modules, room);
  const who = can(room.me.role, "manageChannels", false) ? "you" : "an admin";
  return (
    <p className="mr-auto">
      {ready} {ready === 1 ? "channel is" : "channels are"} ready, out of {all}{" "}
      integrations.{" "}
      {trouble.length > 0 && (
        <b className="font-semibold text-mh-red">
          {joined(trouble)} {trouble.length === 1 ? "needs" : "need"} {who}.
        </b>
      )}
    </p>
  );
}

function Find({
  shown: { category, query },
  onChange,
}: {
  shown: Shown;
  onChange: (shown: Shown) => void;
}) {
  return (
    <div
      className="mh-round flex flex-wrap gap-3 mh-phone:w-full!"
      role="search"
    >
      <div className="w-42">
        <Field
          as="select"
          label="Category"
          hideLabel
          value={category}
          onChange={({ target }) =>
            onChange({ query, category: target.value as Category | "all" })
          }
        >
          <option value="all">All</option>
          {CATEGORIES.map(({ id, name }) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Field>
      </div>
      <div className="mh-search w-75 mh-phone:w-full!">
        <Field
          type="search"
          label="Search integrations"
          hideLabel
          placeholder="Search integrations"
          value={query}
          onChange={({ target }) => onChange({ category, query: target.value })}
        />
        <Icon name="find" />
      </div>
    </div>
  );
}

const Nothing = ({ query, onAll }: { query: string; onAll: () => void }) => (
  <EmptyState
    title={`Nothing here for “${query.trim()}”`}
    action={
      <Button look="solid" onClick={onAll}>
        Show all
      </Button>
    }
  >
    If a service isn’t in the list, the{" "}
    <a className="mh-link" href={hrefOf("integrations", "webhook")}>
      webhook
    </a>{" "}
    reaches it through Zapier, Make or n8n.
  </EmptyState>
);
