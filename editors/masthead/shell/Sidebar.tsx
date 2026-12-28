/**
 * The bar on the left: whose publication this is, the places, what goes out next
 * and what the person is writing. As a rail it has only its signs.
 */
import type { ReactNode } from "react";
import { hrefOf } from "../lib/place.js";
import { useMinute, useReady, useRoom } from "../lib/use-newsroom.js";
import { usePlace } from "../lib/use-place.js";
import { Icon, IconButton, LinkButton, Tooltip } from "../ui/index.js";
import type { IconName } from "../ui/icons.js";
import { Groups } from "./Groups.js";
import { useHost } from "./host.js";
import { MenuButton } from "./MenuButton.js";
import { PersonMenu } from "./PersonMenu.js";
import { Places } from "./Places.js";

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

export interface SidebarProps {
  onFind: () => void;
  onShortcuts: () => void;
}

/** The name, as on the front of a newspaper, and whose time all this is in. */
export function Name() {
  const { publication } = useReady();
  const { times } = useRoom();
  const now = useMinute();
  const name = publication.state.name?.trim() || "Masthead";
  return (
    // A long name is cut off here. All of it is in the tooltip.
    <a className="mh-title" href={hrefOf("desk")} title={name}>
      <span className="mh-name" dir="auto">
        {name}
      </span>
      <span className="mh-dateline">
        {times.clock(now)} in {times.city}
      </span>
    </a>
  );
}

/** Everything. `end` stands beside the name, such as what closes it. */
export function Sidebar({
  onFind,
  onShortcuts,
  end,
}: SidebarProps & { end?: ReactNode }) {
  const isNew = usePlace().view === "new";
  return (
    <>
      <div className="mh-sidebar-head mh-slab">
        <Name />
        {end}
      </div>
      <div className="mh-sidebar-do">
        <LinkButton
          look="solid"
          icon="plus"
          href={hrefOf("new")}
          aria-current={isNew ? "page" : undefined}
        >
          New post
        </LinkButton>
        <button
          type="button"
          className="mh-find"
          aria-label="Find a post or do something"
          aria-haspopup="dialog"
          onClick={onFind}
        >
          <Icon name="find" />
          Find or do
          <span className="mh-kbd ml-auto">{isMac() ? "⌘ K" : "Ctrl K"}</span>
        </button>
      </div>
      <div className="mh-sidebar-list">
        <Places />
        <Groups />
      </div>
      <div className="mh-sidebar-foot">
        <PersonMenu onShortcuts={onShortcuts} />
        <ThemeButton />
      </div>
    </>
  );
}

/** Only the signs. Their names are read out, and shown beside them. */
export function Rail({
  onFind,
  onShortcuts,
  onWiden,
}: SidebarProps & { onWiden: () => void }) {
  const isNew = usePlace().view === "new";
  return (
    <>
      <div className="mh-sidebar-head mh-slab">
        <MenuButton label="Show the whole sidebar" onOpen={onWiden} />
      </div>
      <div className="mh-sidebar-do">
        <Tooltip text="New post" align="beside">
          {() => (
            <a
              className="mh-rail-new"
              href={hrefOf("new")}
              aria-current={isNew ? "page" : undefined}
            >
              <Icon name="plus" />
              <span className="sr-only">New post</span>
            </a>
          )}
        </Tooltip>
        <Sign
          icon="find"
          label="Find a post or do something"
          onPress={onFind}
          hasDialog
        />
      </div>
      <div className="mh-sidebar-list">
        <Places isRail />
      </div>
      <div className="mh-sidebar-foot">
        <ThemeButton isRail />
        <PersonMenu onShortcuts={onShortcuts} isRail />
      </div>
    </>
  );
}

function Sign({
  icon,
  label,
  onPress,
  hasDialog,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  hasDialog?: boolean;
}) {
  return (
    <Tooltip text={label} align="beside">
      {() => (
        <button
          type="button"
          className="mh-iconbtn"
          aria-label={label}
          aria-haspopup={hasDialog ? "dialog" : undefined}
          onClick={onPress}
        >
          <Icon name={icon} />
        </button>
      )}
    </Tooltip>
  );
}

function ThemeButton({ isRail }: { isRail?: boolean }) {
  const { isDark, setDark } = useHost();
  const icon = isDark ? "sun" : "moon";
  const label = isDark ? "Use the light theme" : "Use the dark theme";
  const press = () => setDark(!isDark);
  return isRail ? (
    <Sign icon={icon} label={label} onPress={press} />
  ) : (
    <IconButton icon={icon} label={label} onClick={press} />
  );
}
