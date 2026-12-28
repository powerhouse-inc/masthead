/** The whole sidebar over the page, on a phone and beside the rail. */
import {
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { IconButton, Modal } from "../ui/index.js";
import { Sidebar, type SidebarProps } from "./Sidebar.js";
import type { DrawerDoor } from "./use-drawer.js";

/** So far to the left, a finger means to push it away. */
const AWAY = 60;

export function Drawer({ door, ...does }: SidebarProps & { door: DrawerDoor }) {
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

  /** Whatever leads somewhere takes the place of the drawer in the history. */
  function onClick(event: MouseEvent) {
    const { target, button, ctrlKey, metaKey, shiftKey, altKey } = event;
    if (button !== 0 || ctrlKey || metaKey || shiftKey || altKey) return;
    const link = target instanceof Element ? target.closest("a") : null;
    const href = link?.getAttribute("href");
    if (!href?.startsWith("#/")) return;
    event.preventDefault();
    leaveFor(href);
  }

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
        onClick={onClick}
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
