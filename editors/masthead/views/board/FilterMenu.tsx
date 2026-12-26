/** One of the board's filters: a button that says what is chosen. */
import type { ReactNode } from "react";
import type { Choice } from "../../lib/board.js";
import { Button, Icon, Menu } from "../../ui/index.js";

export function FilterMenu({
  name,
  all,
  choices,
  chosen,
  chosenName,
  none,
  startOf,
  onChoose,
}: {
  /** What it filters by: `Channel`. */
  name: string;
  /** The way to see all again: `All channels`. */
  all: string;
  choices: readonly Choice[];
  chosen: string | null;
  /** Also for one that is no longer among the choices. */
  chosenName: string;
  /** What to say if there is nothing to choose. */
  none: string;
  startOf?: (id: string) => ReactNode;
  onChoose: (id: string | null) => void;
}) {
  const isOn = chosen !== null;
  const items = [
    ...(isOn || choices.length > 0
      ? [
          {
            key: "",
            label: all,
            isChecked: !isOn,
            onSelect: () => onChoose(null),
          },
        ]
      : []),
    ...choices.map(({ id, name: label }) => ({
      key: `= ${id}`,
      label,
      start: startOf?.(id),
      isChecked: id === chosen,
      onSelect: () => onChoose(id),
    })),
  ];
  return (
    <Menu label={name} items={items} note={items.length === 0 ? none : null}>
      {(trigger) => (
        <Button
          {...trigger}
          look={isOn ? "solid" : "line"}
          aria-label={isOn ? `${name}: ${chosenName}` : name}
        >
          <span className="mh-filter-name">{isOn ? chosenName : name}</span>
          <Icon name="down" />
        </Button>
      )}
    </Menu>
  );
}
