/**
 * Moving things on a screen: by drag, with the keys and by tap. A screen puts
 * `<Moving>` around its things and places, `useMovable` on each thing and a
 * `<DropZone>` around each place. `lib/moving.ts` has the rest.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { createMover, type Arrow, type MoveRules } from "../lib/moving.js";
import { MoveBar } from "./MoveBar.js";
import { MovingContext } from "./moving-context.js";
import { useToaster } from "./Toasts.js";

const ARROWS: Partial<Record<string, Arrow>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};
/** A dialog or a menu that is open has the keys to itself. */
const OPEN = "dialog[open], [role=menu]:popover-open";
const WRITING = "input, textarea, select, [contenteditable]";

export interface MovingProps {
  rules: MoveRules;
  /** Brings the place that is aimed at with the keys onto the screen. */
  onAim?: (key: string) => void;
  /** What the arrow keys do here, in a sentence for the bar. */
  keys: string;
  /** What to do with something under the pointer, as long as it is nowhere. */
  hint: string;
  children: ReactNode;
}

export function Moving({ rules, onAim, keys, hint, children }: MovingProps) {
  const { say } = useToaster();
  const [said, setSaid] = useState("");
  const [app, setApp] = useState<Element | null>(null);
  const area = useRef<HTMLDivElement | null>(null);
  /** What was moved with the keys or by a tap, and not by a drag. */
  const chosen = useRef(new Set<string>());

  /** The keyboard goes along with what it has moved. */
  const focusOn = useCallback((id: string, key: string | null) => {
    const active = document.activeElement;
    if (active?.closest(WRITING) || document.querySelector(OPEN)) return;
    const thing = `[data-movable="${CSS.escape(id)}"] a`;
    const place = key && `[data-target="${CSS.escape(key)}"] ${thing}`;
    const found =
      (place && area.current?.querySelector<HTMLElement>(place)) ||
      area.current?.querySelector<HTMLElement>(thing);
    (found || area.current)?.focus({ preventScroll: !found });
  }, []);

  const [mover] = useState(() =>
    createMover(rules, {
      tell: setSaid,
      refuse: (text) => say({ text }),
    }),
  );
  useLayoutEffect(() => {
    async function drop(id: string, key: string) {
      const isDone = await rules.drop(id, key);
      // Dropped with the mouse, the focus stays with the mouse.
      if (chosen.current.delete(id)) {
        requestAnimationFrame(() => {
          if (mover.held() === null) focusOn(id, isDone ? key : null);
        });
      }
      return isDone;
    }
    mover.follow({ ...rules, drop });
  }, [mover, rules, focusOn]);

  const held = useSyncExternalStore(mover.subscribe, mover.held);
  const isChoosing = held?.how === "choose";
  const aim = isChoosing ? held.aim : null;
  const turnTo = useRef(onAim);
  useEffect(() => {
    turnTo.current = onAim;
  });
  useEffect(() => {
    if (aim !== null) turnTo.current?.(aim);
  }, [aim]);

  // Once the bar is gone, its button can't have the focus any more.
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (held !== null && !isChoosing) chosen.current.delete(held.id);
    if (isChoosing) {
      last.current = held.id;
      chosen.current.add(held.id);
    } else if (last.current !== null) {
      focusOn(last.current, null);
      last.current = null;
    }
  }, [isChoosing, held, focusOn]);

  useEffect(() => {
    if (held === null) return;
    function onKeyDown(event: KeyboardEvent) {
      const { target, key, ctrlKey, metaKey, altKey } = event;
      const isOurs =
        target === document.body ||
        (target instanceof Element && app?.contains(target));
      if (!isOurs || ctrlKey || metaKey || altKey) return;
      if (app?.querySelector(OPEN)) return;
      const arrow = ARROWS[key];
      const isButton =
        target instanceof Element && target.closest("button") !== null;
      if (key === "Escape") mover.cancel();
      else if (!isChoosing) return;
      else if (arrow) mover.step(arrow);
      else if (key === "Enter" && !isButton) void mover.drop();
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [held, isChoosing, mover, app]);

  const setArea = useCallback((element: HTMLDivElement | null) => {
    area.current = element;
    setApp(element?.closest(".mh-app") ?? null);
  }, []);
  const moving = useMemo(() => ({ mover, rules }), [mover, rules]);
  return (
    <MovingContext value={moving}>
      <div
        ref={setArea}
        tabIndex={-1}
        className="mh-moving"
        data-moving={held?.how}
      >
        {children}
        <p className="sr-only" aria-live="assertive">
          {said}
        </p>
      </div>
      {held &&
        app &&
        createPortal(
          <MoveBar
            held={held}
            mover={mover}
            rules={rules}
            keys={keys}
            hint={hint}
          />,
          app,
        )}
    </MovingContext>
  );
}
