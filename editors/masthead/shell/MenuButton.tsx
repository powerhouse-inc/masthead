import { needsSay } from "../lib/drive-badge.js";
import { useNeedCount } from "../views/use-need-count.js";
import { Icon } from "../ui/index.js";
import { Count } from "./Count.js";

/** Opens the whole sidebar over the page, where there is no room beside it. */
export function MenuButton({
  label,
  hasCount,
  onOpen,
}: {
  label: string;
  /** Where the number on the Desk isn't in sight. */
  hasCount?: boolean;
  onOpen: () => void;
}) {
  const count = useNeedCount();
  const shows = hasCount === true && count > 0;
  return (
    <button
      type="button"
      className="mh-iconbtn mh-menubtn"
      aria-label={shows ? `${label}. ${needsSay(count)}` : label}
      title={label}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <Icon name="menu" />
      {shows && <Count count={count} />}
    </button>
  );
}
