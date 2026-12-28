/** The app's icons, all drawn for it with one pen. */
import type { ReactNode } from "react";

/** A path, and shapes that a path can't say. */
export function Drawing({ d, children }: { d?: string; children?: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {d && <path d={d} />}
      {children}
    </svg>
  );
}

const ICONS = {
  find: { d: "M15.5 15.5L20 20", more: <circle cx="10.5" cy="10.5" r="6.5" /> },
  plus: { d: "M12 5v14M5 12h14" },
  close: { d: "M6 6l12 12M18 6L6 18" },
  check: { d: "M5 12.5l4.5 4.5L19 7.5" },
  sun: {
    d: "M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4",
    more: <circle cx="12" cy="12" r="4" />,
  },
  moon: { d: "M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z" },
  move: {
    d: "M12 4v16M4 12h16M9.5 6.5L12 4l2.5 2.5M9.5 17.5L12 20l2.5-2.5M6.5 9.5L4 12l2.5 2.5M17.5 9.5L20 12l-2.5 2.5",
  },
  copy: {
    d: "M15 8V5H5v10h3",
    more: <rect x="8.5" y="8.5" width="11" height="11" rx="1" />,
  },
  out: { d: "M10 5H5v14h14v-5M13 5h6v6M19 5l-8 8" },
  desk: { d: "M4 6h16M4 12h7M4 18h7M15 12h5v6h-5z" },
  calendar: {
    d: "M4.5 9.5h15M8.5 4v3M15.5 4v3",
    more: <rect x="4.5" y="5.5" width="15" height="14" rx="1.5" />,
  },
  board: { d: "M5 5v14M12 5v9M19 5v12" },
  archive: {
    d: "M6 9.5V19h12V9.5M10 13h4",
    more: <rect x="4" y="5" width="16" height="4.5" rx="1" />,
  },
  plug: { d: "M9 4v5M15 4v5M6.5 9h11v3a5.5 5.5 0 0 1-11 0zM12 17.5V21" },
  settings: {
    d: "M4 7h8M18 7h2M4 17h2M12 17h8",
    more: (
      <>
        <circle cx="15" cy="7" r="2.6" />
        <circle cx="9" cy="17" r="2.6" />
      </>
    ),
  },
  heading: { d: "M6 5v14M18 5v14M6 12h12" },
  bold: { d: "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z" },
  italic: { d: "M10 5h7M7 19h7M14 5l-4 14" },
  link: {
    d: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  },
  list: {
    d: "M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
  },
  menu: { d: "M4 6.5h16M4 12h16M4 17.5h16" },
  left: { d: "M14.5 6l-6 6 6 6" },
  right: { d: "M9.5 6l6 6-6 6" },
  down: { d: "M6 9.5l6 6 6-6" },
} satisfies Record<string, { d: string; more?: ReactNode }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name }: { name: IconName }) {
  const icon: { d: string; more?: ReactNode } = ICONS[name];
  return <Drawing d={icon.d}>{icon.more}</Drawing>;
}
