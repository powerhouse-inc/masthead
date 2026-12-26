/** Moving without posts: three columns, one that takes nothing and a long one. */
import { useMemo, useState } from "react";
import type { MoveRules } from "../lib/moving.js";
import {
  Button,
  DropZone,
  Moving,
  useMovable,
  useTarget,
} from "../ui/index.js";

const COLUMNS = ["Drafts", "Out", "Ideas"];
const CARDS = Array.from({ length: 28 }, (_, index) => `Card ${index + 1}`);

export function MovingDemo() {
  const [places, setPlaces] = useState(
    () =>
      new Map(CARDS.map((id, index) => [id, index < 2 ? "Drafts" : "Ideas"])),
  );
  const put = (id: string, column: string) =>
    setPlaces((now) => new Map(now).set(id, column));
  const rules = useMemo((): MoveRules => {
    const near = (column: string, step: number) =>
      COLUMNS.at(COLUMNS.indexOf(column) + step) ?? null;
    return {
      nameOf: (id) => id,
      whyNot: () => null,
      startOf: (id) => places.get(id) ?? null,
      nowhere: "",
      next: (_, from, arrow) =>
        near(from, arrow === "left" || arrow === "up" ? -1 : 1),
      target: (id, key) => ({
        key,
        verb: "Move here",
        place: key,
        says: `It goes to ${key}.`,
        why: key === "Out" ? "Nothing gets here by hand." : null,
        isHome: places.get(id) === key,
      }),
      drop(id, key) {
        put(id, key);
        return Promise.resolve(true);
      },
    };
  }, [places]);
  return (
    <div className="w-full">
      <Moving rules={rules} keys="Left and right choose." hint="Let go.">
        <div className="mb-3 flex gap-2">
          <Button onClick={() => put("Card 4", "Drafts")}>
            Somebody moves card 4
          </Button>
        </div>
        <div className="grid grid-cols-3 items-start gap-6">
          {COLUMNS.map((column) => (
            <Column
              key={column}
              name={column}
              cards={CARDS.filter((id) => places.get(id) === column)}
            />
          ))}
        </div>
      </Moving>
    </div>
  );
}

function Column({ name, cards }: { name: string; cards: readonly string[] }) {
  const why = useTarget(name)?.why;
  return (
    <DropZone target={name} className="grid gap-2 p-2">
      <h3 className="font-semibold">{name}</h3>
      {why && <p className="text-mh-sm text-mh-ink-soft">{why}</p>}
      {cards.map((id) => (
        <Card key={id} id={id} />
      ))}
    </DropZone>
  );
}

function Card({ id }: { id: string }) {
  const { props, pick } = useMovable(id);
  return (
    <div {...props} className="mh-post">
      <a href="#/desk" draggable={false}>
        {id}
      </a>
      <Button data-stays onClick={pick}>
        Move {id}
      </Button>
    </div>
  );
}
