import {
  useEffect,
  useRef,
  useSyncExternalStore,
  type HTMLAttributes,
} from "react";
import { isCalm } from "../lib/use-place.js";
import { useMoving } from "./moving-context.js";

export interface DropZoneProps extends HTMLAttributes<HTMLDivElement> {
  /** Its key in the screen's `MoveRules`. */
  target: string;
}

/**
 * A place for things. While one is being moved, it shows what a drop there does,
 * and can be pressed. Where nothing can go, `data-shut` is set, and the bar says
 * why as soon as somebody aims at it.
 */
export function DropZone({ target: key, children, ...rest }: DropZoneProps) {
  const { mover, rules } = useMoving();
  const { subscribe } = mover;
  const element = useRef<HTMLDivElement>(null);
  const held = useSyncExternalStore(subscribe, () => mover.held()?.id ?? null);
  const how = useSyncExternalStore(subscribe, () => mover.held()?.how ?? null);
  const isAim = useSyncExternalStore(
    subscribe,
    () => mover.held()?.aim === key,
  );
  const isTaking = useSyncExternalStore(subscribe, () => mover.isTaking(key));
  const target = held === null ? null : rules.target(held, key);
  const isHome = target?.isHome === true;
  const isOpen = target !== null && target.why === null && !isHome;

  /** What the pointer is on is on the screen already. */
  const isPointed = useRef(false);
  useEffect(() => {
    if (!isAim || how !== "choose" || isPointed.current) return;
    element.current?.scrollIntoView({
      block: "nearest",
      behavior: isCalm() ? "auto" : "smooth",
    });
  }, [isAim, how]);

  return (
    <div
      {...rest}
      ref={element}
      data-target={key}
      data-open={isOpen || undefined}
      data-shut={(target !== null && target.why !== null) || undefined}
      data-home={(isHome && how === "choose") || undefined}
      data-aim={isAim || undefined}
      data-taking={isTaking || undefined}
    >
      {children}
      {isOpen && how === "drag" && (
        <span className="mh-verb" aria-hidden="true">
          {target.verb}
        </span>
      )}
      {isOpen && how === "choose" && (
        <button
          type="button"
          className="mh-press"
          onPointerEnter={() => {
            isPointed.current = true;
            mover.aimAt(key);
          }}
          onPointerLeave={() => {
            isPointed.current = false;
          }}
          onFocus={() => mover.aimAt(key)}
          onClick={() => void mover.drop(key)}
        >
          <span className="mh-verb">{target.verb}</span>
          <span className="sr-only">
            {target.place}. {target.says}
          </span>
        </button>
      )}
    </div>
  );
}
