import { needsSay } from "../lib/drive-badge.js";
import { shortCount } from "../lib/sidebar.js";

/** How many things need the person. The whole number is read out. */
export const Count = ({ count }: { count: number }) => (
  <span className="mh-count">
    <span aria-hidden="true">{shortCount(count)}</span>
    <span className="sr-only">{needsSay(count)}</span>
  </span>
);
