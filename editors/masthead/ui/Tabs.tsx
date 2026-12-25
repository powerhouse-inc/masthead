import { useRef, type KeyboardEvent, type ReactNode } from "react";

export interface TabsProps<T extends string> {
  /** What the tabs are of. Read out. */
  label: string;
  tabs: readonly { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
  /** For their ids: the panel is `<name>-panel`, a tab `<name>-<id>`. */
  name: string;
}

/** Two to four views of the same thing. Arrow keys move between them. */
export function Tabs<T extends string>({
  label,
  tabs,
  selected,
  onSelect,
  name,
}: TabsProps<T>) {
  const list = useRef<HTMLDivElement>(null);

  function onKeyDown(event: KeyboardEvent) {
    const index = tabs.findIndex(({ id }) => id === selected);
    const next: Record<string, number> = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: index - 1,
      Home: 0,
      End: -1,
    };
    const tab = event.key in next ? tabs.at(next[event.key]) : undefined;
    if (tab === undefined) return;
    event.preventDefault();
    onSelect(tab.id);
    list.current
      ?.querySelector<HTMLElement>(`#${CSS.escape(`${name}-${tab.id}`)}`)
      ?.focus();
  }

  return (
    <div
      ref={list}
      role="tablist"
      aria-label={label}
      className="mh-tabs"
      onKeyDown={onKeyDown}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`${name}-${tab.id}`}
          aria-selected={tab.id === selected}
          aria-controls={`${name}-panel`}
          tabIndex={tab.id === selected ? 0 : -1}
          onClick={() => onSelect(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

/** What the selected tab shows. */
export const TabPanel = ({
  name,
  selected,
  children,
}: {
  name: string;
  selected: string;
  children: ReactNode;
}) => (
  <div
    role="tabpanel"
    id={`${name}-panel`}
    aria-labelledby={`${name}-${selected}`}
  >
    {children}
  </div>
);
