/** The whole sidebar over the page, beside the rail and on a phone. */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type Ref,
} from "react";
import { isNowhere } from "../lib/focus.js";
import type { Stage } from "../phone/phone-sidebar.js";
import { IconButton, Modal } from "../ui/index.js";
import { Sidebar, type SidebarProps } from "./Sidebar.js";
import type { DrawerDoor } from "./use-drawer.js";

/** So far to the left, a finger means to push it away. */
const AWAY = 60;

type DrawerProps = SidebarProps & { door: DrawerDoor };

/** Whatever leads somewhere takes the place of the drawer in the history. */
const leadOn = (leaveFor: DrawerDoor["leaveFor"]) => (event: MouseEvent) => {
  const { target, button, ctrlKey, metaKey, shiftKey, altKey } = event;
  if (button !== 0 || ctrlKey || metaKey || shiftKey || altKey) return;
  const link = target instanceof Element ? target.closest("a") : null;
  const href = link?.getAttribute("href");
  if (!href?.startsWith("#/")) return;
  event.preventDefault();
  leaveFor(href);
};

/**
 * On a phone. It is no `<dialog>`: that would lie over Connect's bar as well,
 * which comes along below it, and nobody could press the other apps there. How
 * it comes and goes is in `phone-sidebar.ts`.
 */
export function PhoneDrawer({
  door: { close, leaveFor },
  stage,
  swipe,
  ...does
}: DrawerProps & { stage: Stage; swipe: Ref<HTMLElement> }) {
  const drawer = useRef<HTMLElement>(null);
  /** What had the focus before, and gets it back. */
  const before = useRef<Element | null>(null);
  const isOpen = stage === "open";
  // Not in the same step as below: to take the focus the browser goes over all
  // styles, and that once more when Connect's bar gets its place after it.
  useEffect(() => {
    if (!isOpen) return;
    before.current = document.activeElement;
    drawer.current?.focus({ preventScroll: true });
  }, [isOpen]);
  useLayoutEffect(() => {
    if (isOpen) return;
    const isHere = drawer.current?.contains(document.activeElement);
    if (!(isHere || isNowhere())) return;
    if (before.current instanceof HTMLElement)
      before.current.focus({ preventScroll: true });
  }, [isOpen]);

  /** A menu or a question over it closes first, by itself. */
  function onKeyDown({ key, target }: KeyboardEvent) {
    const isOver =
      target instanceof Element && target.closest("dialog, [popover]");
    if (key === "Escape" && !isOver) close();
  }

  return (
    <div
      ref={swipe as Ref<HTMLDivElement>}
      data-app-sidebar={stage}
      inert={!isOpen}
      onKeyDown={onKeyDown}
    >
      {/* The sidebar itself has the button for whoever can't see this. */}
      <div data-app-dim aria-hidden="true" onClick={close} />
      <aside
        ref={drawer}
        data-app-drawer
        className="mh-sidebar mh-drawer"
        aria-label="Menu"
        tabIndex={-1}
        onClick={leadOn(leaveFor)}
      >
        <Sidebar
          {...does}
          end={
            <IconButton icon="close" label="Close the menu" onClick={close} />
          }
        />
      </aside>
    </div>
  );
}

/** Beside the rail, and in a window as narrow as a phone. */
export function Drawer({ door, ...does }: DrawerProps) {
  const inside = useRef<HTMLDivElement>(null);
  const { close, leaveFor } = door;

  // It lies over the app, and not over what Connect has beside it.
  useLayoutEffect(() => {
    const dialog = inside.current?.closest("dialog");
    const app = dialog?.closest(".mh");
    if (!dialog || !app) return;
    const observer = new ResizeObserver(() => {
      const { left, top, height } = app.getBoundingClientRect();
      dialog.style.left = `${left}px`;
      dialog.style.top = `${top}px`;
      dialog.style.height = `${height}px`;
    });
    observer.observe(app);
    return () => observer.disconnect();
  }, []);

  const start = useRef<{ x: number; id: number } | null>(null);
  const pushed = ({ clientX }: PointerEvent) =>
    Math.min(0, clientX - (start.current?.x ?? clientX));
  const move = (x: number) => {
    const dialog = inside.current?.closest("dialog");
    if (dialog) dialog.style.translate = x === 0 ? "" : `${x}px`;
  };
  function onPointerDown(event: PointerEvent) {
    const { pointerType, clientX, pointerId, target } = event;
    // A menu or a question over it is no part of what is pushed away.
    const over =
      target instanceof Element && target.closest("dialog, [popover]");
    if (over !== inside.current?.closest("dialog")) return;
    if (pointerType !== "mouse") start.current = { x: clientX, id: pointerId };
  }
  function onPointerMove(event: PointerEvent) {
    if (start.current?.id === event.pointerId) move(pushed(event));
  }
  function onPointerUp(event: PointerEvent) {
    if (start.current?.id !== event.pointerId) return;
    const isAway = pushed(event) < -AWAY;
    start.current = null;
    if (isAway) close();
    else move(0);
  }
  /** The finger scrolls the list after all. */
  function onPointerCancel() {
    start.current = null;
    move(0);
  }

  return (
    <Modal className="mh-drawer" label="Menu" onClose={close}>
      <div
        ref={inside}
        className="mh-sidebar"
        onClick={leadOn(leaveFor)}
        {...{ onPointerDown, onPointerMove, onPointerUp, onPointerCancel }}
      >
        <Sidebar
          {...does}
          end={
            <IconButton icon="close" label="Close the menu" onClick={close} />
          }
        />
      </div>
    </Modal>
  );
}
