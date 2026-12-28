/** On a phone, the row on top: the menu, whose publication this is, New post. */
import { useEffect } from "react";
import { hrefOf } from "../lib/place.js";
import { useNeedCount } from "../views/use-need-count.js";
import { usePlace } from "../lib/use-place.js";
import { LinkButton } from "../ui/index.js";
import { useHost } from "./host.js";
import { MenuButton } from "./MenuButton.js";
import { Name } from "./Sidebar.js";

/** The same number for Connect, on the publication's drive. */
export function TellNeeds() {
  const count = useNeedCount();
  const { tellNeeds } = useHost();
  useEffect(() => tellNeeds?.(count), [count, tellNeeds]);
  return null;
}

export function Bar({ onMenu }: { onMenu: () => void }) {
  const isNew = usePlace().view === "new";
  return (
    <div className="mh-bar">
      <MenuButton label="Open the menu" hasCount onOpen={onMenu} />
      <Name />
      <LinkButton
        look="solid"
        icon="plus"
        href={hrefOf("new")}
        aria-current={isNew ? "page" : undefined}
      >
        New post
      </LinkButton>
    </div>
  );
}
