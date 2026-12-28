import { useEffect, useId, useRef, type ReactNode } from "react";
import { moveBeside, type Align } from "./float.js";

export interface TooltipProps {
  text: string;
  align?: Align;
  /** Spread what it gets on the button or link that needs the explanation. */
  children: (props: { "aria-describedby": string }) => ReactNode;
}

/**
 * A few more words on hover and on focus. Never the only place for something
 * that people need: on a phone there is no hover.
 */
export function Tooltip({ text, align = "center", children }: TooltipProps) {
  const id = useId();
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function show() {
    clearTimeout(timer.current);
    const about = anchor.current?.firstElementChild;
    if (!tip.current || !about || tip.current.matches(":popover-open")) return;
    tip.current.showPopover();
    moveBeside(tip.current, about, align);
  }
  const hide = () => {
    if (tip.current?.matches(":popover-open")) tip.current.hidePopover();
  };
  /** Late enough to move the pointer onto it. */
  const hideSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(hide, 120);
  };

  return (
    <span
      ref={anchor}
      className="contents"
      onPointerEnter={show}
      onPointerLeave={hideSoon}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(event) => {
        if (event.key === "Escape") hide();
      }}
    >
      {children({ "aria-describedby": id })}
      <span
        ref={tip}
        id={id}
        role="tooltip"
        popover="manual"
        className="mh-tooltip"
      >
        {text}
      </span>
    </span>
  );
}
