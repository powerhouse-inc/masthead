/** The bar on top, and the same places at the bottom of a phone. */
import { useEffect, type ReactNode } from "react";
import { needsSay } from "../lib/drive-badge.js";
import { hrefOf, type View } from "../lib/place.js";
import { useNeedCount } from "../views/use-need-count.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { usePlace } from "../lib/use-place.js";
import { Icon, IconButton, LinkButton } from "../ui/index.js";
import type { IconName } from "../ui/icons.js";
import { useHost } from "./host.js";
import { PersonMenu } from "./PersonMenu.js";

const PLACES: { view: View; label: string; icon: IconName }[] = [
  { view: "desk", label: "Desk", icon: "desk" },
  { view: "calendar", label: "Calendar", icon: "calendar" },
  { view: "board", label: "Board", icon: "board" },
  { view: "integrations", label: "Integrations", icon: "plug" },
];

/** The same number for Connect, on the publication's drive. */
export function TellNeeds() {
  const count = useNeedCount();
  const { tellNeeds } = useHost();
  useEffect(() => tellNeeds?.(count), [count, tellNeeds]);
  return null;
}

function PlaceLinks({ children }: { children: (place: Link) => ReactNode }) {
  const { view, opener } = usePlace();
  const count = useNeedCount();
  return PLACES.map((place) =>
    children({
      ...place,
      isHere: view === place.view,
      isFrom: view === "post" && opener === place.view,
      count: place.view === "desk" && count > 0 ? count : null,
    }),
  );
}
type Link = (typeof PLACES)[number] & {
  isHere: boolean;
  /** The post on the screen was opened from there. */
  isFrom: boolean;
  count: number | null;
};

const Count = ({ count }: { count: number }) => (
  <span className="mh-count">
    <span aria-hidden="true">{count}</span>
    <span className="sr-only">{needsSay(count)}</span>
  </span>
);

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

export function Bar({
  onFind,
  onShortcuts,
}: {
  onFind: () => void;
  onShortcuts: () => void;
}) {
  const { publication } = useReady();
  const { times } = useRoom();
  const now = useMinute();
  const { isDark, setDark } = useHost();
  return (
    <div className="mh-bar">
      <div className="mh-title">
        <a className="mh-name" href={hrefOf("desk")}>
          {publication.state.name ?? "Masthead"}
        </a>
        <span className="mh-dateline">
          {times.clock(now)} in {times.city}
        </span>
      </div>
      <nav className="mh-nav" aria-label="Main">
        <PlaceLinks>
          {({ view, label, isHere, isFrom, count }) => (
            <a
              key={view}
              href={hrefOf(view)}
              aria-current={isHere ? "page" : undefined}
              data-from={isFrom || undefined}
            >
              {label}
              {count !== null && <Count count={count} />}
            </a>
          )}
        </PlaceLinks>
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          className="mh-find"
          aria-label="Find a post or do something"
          aria-haspopup="dialog"
          onClick={onFind}
        >
          <Icon name="find" />
          <span className="mh-mid:hidden!">Find or do</span>
          <span className="mh-kbd mh-only-wide">
            {isMac() ? "⌘ K" : "Ctrl K"}
          </span>
        </button>
        <span className="mh-only-wide">
          <LinkButton look="solid" icon="plus" href={hrefOf("new")}>
            New post
          </LinkButton>
        </span>
        <IconButton
          icon={isDark ? "sun" : "moon"}
          label={isDark ? "Use the light theme" : "Use the dark theme"}
          onClick={() => setDark(!isDark)}
        />
        <PersonMenu onShortcuts={onShortcuts} />
      </div>
    </div>
  );
}

export function TabBar() {
  const { view } = usePlace();
  return (
    <nav className="mh-tabbar" aria-label="Main">
      <PlaceLinks>
        {(place) => {
          const link = (
            <a
              key={place.view}
              href={hrefOf(place.view)}
              aria-current={place.isHere ? "page" : undefined}
              data-from={place.isFrom || undefined}
            >
              <Icon name={place.icon} />
              {place.label}
              {place.count !== null && <Count count={place.count} />}
            </a>
          );
          // New post stands in the middle, where a thumb finds it.
          return place.view !== "board" ? (
            link
          ) : (
            <NewLink key="new" isHere={view === "new"} after={link} />
          );
        }}
      </PlaceLinks>
    </nav>
  );
}

const NewLink = ({ isHere, after }: { isHere: boolean; after: ReactNode }) => (
  <>
    <a href={hrefOf("new")} data-new aria-current={isHere ? "page" : undefined}>
      <Icon name="plus" />
      New post
    </a>
    {after}
  </>
);
