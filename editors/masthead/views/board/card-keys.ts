/** The keyboard on the board: with a card in focus, the arrows go to the next. */
import type { KeyboardEvent } from "react";

const CARD = "[data-movable]";
const COLUMN = "[data-step]";

const cardsIn = (column: Element) => [
  ...column.querySelectorAll<HTMLElement>(CARD),
];
const middleOf = (element: Element) => {
  const { top, height } = element.getBoundingClientRect();
  return top + height / 2;
};

export const focusCard = (
  card: Element | null | undefined,
  options?: FocusOptions,
) => card?.querySelector("a")?.focus(options);

/** The card that an arrow leads to from this one, or undefined. */
export function cardBeside(
  area: Element,
  card: Element,
  key: string,
): HTMLElement | undefined {
  const column = card.closest(COLUMN);
  if (!column) return undefined;
  if (key === "ArrowUp" || key === "ArrowDown") {
    const cards: Element[] = cardsIn(column);
    const next = cards.indexOf(card) + (key === "ArrowDown" ? 1 : -1);
    return cards[next] as HTMLElement | undefined;
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") return undefined;
  const columns = [...area.querySelectorAll(COLUMN)];
  const at = columns.indexOf(column);
  const others =
    key === "ArrowRight"
      ? columns.slice(at + 1)
      : columns.slice(0, at).reverse();
  const next = others.map(cardsIn).find((cards) => cards.length > 0);
  const height = middleOf(card);
  return next?.reduce((nearest, one) =>
    Math.abs(middleOf(one) - height) < Math.abs(middleOf(nearest) - height)
      ? one
      : nearest,
  );
}

export function onCardKey(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  const { ctrlKey, metaKey, altKey, shiftKey } = event;
  if (ctrlKey || metaKey || altKey || shiftKey) return;
  const card = target instanceof Element ? target.closest(CARD) : null;
  const next = card && cardBeside(currentTarget, card, key);
  if (!next) return;
  event.preventDefault();
  focusCard(next);
}
