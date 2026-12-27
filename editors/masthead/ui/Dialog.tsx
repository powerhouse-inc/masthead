import {
  useId,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
} from "react";
import { IconButton } from "./Button.js";

/** What somebody fills in or chooses first. `data-start` marks other choices. */
const FIRST =
  ":is(input, select, textarea, [data-start] button):not(:disabled, [readonly], [type=hidden], [type=file])";

/** Goes to the first field. False if there is none, or none that suits. */
function startIn(dialog: HTMLElement): boolean {
  const first = dialog.querySelector<HTMLElement>(FIRST);
  if (!first) return false;
  const { bottom } = first.getBoundingClientRect();
  // What has to be read before stays in sight.
  if (bottom > dialog.getBoundingClientRect().bottom) return false;
  const isText = first.matches(
    "input:not([type=radio], [type=checkbox]), textarea",
  );
  // On a phone, the keyboard would hide the rest of the form.
  if (isText && window.matchMedia("(pointer: coarse)").matches) return false;
  const chosen = first.matches("[type=radio]")
    ? dialog.querySelector<HTMLElement>("input[type=radio]:checked")
    : null;
  (chosen ?? first).focus({ preventScroll: true });
  return true;
}

/**
 * By itself, the browser starts on the first thing to press, which is Close, and
 * Enter would close it. A form may come a moment later. A question without
 * anything to fill in stays there: nobody deletes anything with an Enter too
 * many. Gives the end of it.
 */
function start(dialog: HTMLElement): () => void {
  if (startIn(dialog)) return () => undefined;
  const { activeElement } = document;
  const observer = new MutationObserver(() => {
    const hasMoved = document.activeElement !== activeElement;
    if (hasMoved || startIn(dialog)) observer.disconnect();
  });
  observer.observe(dialog, { childList: true, subtree: true });
  return () => observer.disconnect();
}

interface ModalProps {
  className: string;
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  children: ReactNode;
}

/**
 * What everything else has to wait for. The browser keeps the focus inside,
 * closes it on Escape and then gives the focus back. Render it while it is
 * open.
 */
export function Modal({
  className,
  onClose,
  label,
  labelledBy,
  children,
}: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    const stop = start(element);
    return () => {
      stop();
      element.close();
    };
  }, []);

  /** A press beside it closes it, too. */
  function onClick({ target, clientX, clientY }: MouseEvent) {
    if (target !== dialog.current) return;
    const { left, right, top, bottom } = dialog.current.getBoundingClientRect();
    const isInside =
      clientX >= left &&
      clientX <= right &&
      clientY >= top &&
      clientY <= bottom;
    if (!isInside) onClose();
  }

  return (
    <dialog
      ref={dialog}
      className={`mh-float ${className}`}
      aria-label={label}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={onClick}
    >
      {children}
    </dialog>
  );
}

export interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Beside the title, such as a channel's mark. */
  start?: ReactNode;
}

const framed = (className: string) =>
  function Framed({ title, onClose, children, start }: DialogProps) {
    const heading = useId();
    return (
      <Modal className={className} onClose={onClose} labelledBy={heading}>
        <header className="mb-3.5 flex items-center gap-3.5">
          {start}
          <h2 id={heading} className="font-mh-head text-mh-h-lg leading-none">
            {title}
          </h2>
          <span className="ml-auto">
            <IconButton icon="close" label="Close" onClick={onClose} />
          </span>
        </header>
        {children}
      </Modal>
    );
  };

/** A question in the middle that needs an answer first. */
export const Dialog = framed("mh-dialog");

/** Everything about one thing, at the right edge, with the list left behind. */
export const SidePanel = framed("mh-panel");
