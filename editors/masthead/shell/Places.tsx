/** The app's places, one below the other. */
import { needsSay } from "../lib/drive-badge.js";
import { hrefOf, type View } from "../lib/place.js";
import { useNeedCount } from "../views/use-need-count.js";
import { usePlace } from "../lib/use-place.js";
import { Icon, Tooltip } from "../ui/index.js";
import type { IconName } from "../ui/icons.js";
import { Count } from "./Count.js";

const PLACES: { view: View; label: string; icon: IconName }[] = [
  { view: "desk", label: "Desk", icon: "desk" },
  { view: "calendar", label: "Calendar", icon: "calendar" },
  { view: "board", label: "Board", icon: "board" },
  { view: "integrations", label: "Integrations", icon: "plug" },
  { view: "settings", label: "Settings", icon: "settings" },
];

export function Places({ isRail }: { isRail?: boolean }) {
  const { view: here, opener } = usePlace();
  const needs = useNeedCount();
  return (
    <nav className="mh-nav" aria-label="Main">
      {PLACES.map(({ view, label, icon }) => {
        const count = view === "desk" && needs > 0 ? needs : null;
        const link = (
          <a
            key={view}
            href={hrefOf(view)}
            aria-current={here === view ? "page" : undefined}
            // The post on the screen was opened from there.
            data-from={(here === "post" && opener === view) || undefined}
          >
            <Icon name={icon} />
            <span className={isRail ? "sr-only" : undefined}>{label}</span>
            {count !== null && <Count count={count} />}
          </a>
        );
        if (!isRail) return link;
        const text = count === null ? label : `${label}. ${needsSay(count)}`;
        return (
          <Tooltip key={view} text={text} align="beside">
            {() => link}
          </Tooltip>
        );
      })}
    </nav>
  );
}
