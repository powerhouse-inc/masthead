import type { Role } from "../../../lib/roles.js";
import { hrefOf } from "../lib/place.js";
import { useReady } from "../lib/use-newsroom.js";
import { initialsOf } from "../ui/Avatar.js";
import { Icon, Menu, type MenuItem } from "../ui/index.js";
import { useHost } from "./host.js";
import { useSignOut } from "./use-sign-out.js";

export const ROLE_NAMES: Record<Role, string> = {
  ADMIN: "Admin",
  EDITOR: "Editor",
  AUTHOR: "Author",
};

/** Who one is here, and what belongs to a person rather than to a post. */
export function PersonMenu({
  onShortcuts,
  isRail,
}: {
  onShortcuts: () => void;
  /** Only the initials. The menu has the rest. */
  isRail?: boolean;
}) {
  const { me } = useReady();
  const { extras = [] } = useHost();
  const { start: signOut, dialog } = useSignOut();
  const items: MenuItem[] = [
    {
      key: "settings",
      label: "Settings",
      hint: "Slots, members, review rules",
      href: hrefOf("settings"),
      start: <Icon name="settings" />,
    },
    { key: "shortcuts", label: "Shortcuts", onSelect: onShortcuts },
    ...extras
      .filter(({ isExtra }) => !isExtra)
      .map(({ key, label, hint, run }) => ({
        key,
        label,
        hint,
        onSelect: run,
      })),
    ...(signOut
      ? [{ key: "sign-out", label: "Sign out", onSelect: signOut }]
      : []),
  ];
  return (
    <>
      <Menu
        label="You"
        note={
          <>
            <b className="block text-mh-md font-semibold text-mh-ink">
              {me.name}
            </b>
            {ROLE_NAMES[me.role]}
          </>
        }
        items={items}
      >
        {(trigger) => (
          <button
            {...trigger}
            type="button"
            className="mh-me"
            aria-label={`You are ${me.name}. Open your menu`}
          >
            <span className="mh-me-sign" aria-hidden="true">
              {initialsOf(me.name)}
            </span>
            {!isRail && (
              <span className="min-w-0">
                <b dir="auto">{me.name}</b>
                <small>{ROLE_NAMES[me.role]}</small>
              </span>
            )}
          </button>
        )}
      </Menu>
      {dialog}
    </>
  );
}
