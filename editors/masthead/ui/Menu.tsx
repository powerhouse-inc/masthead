import {
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type ToggleEvent,
} from "react";
import { moveBeside } from "./float.js";

export interface MenuItem {
  key: string;
  label: string;
  /** Smaller, below the label. */
  hint?: string;
  /** An icon or a mark in front. */
  start?: ReactNode;
  /** Where it leads, or what it does. */
  href?: string;
  onSelect?: () => void;
  /** Given for one of several, of which one holds. */
  isChecked?: boolean;
  /** It can't be chosen now, and `hint` says why. */
  isOff?: boolean;
}

/** To be spread on the button that opens the menu. */
export interface MenuTrigger {
  id: string;
  popoverTarget: string;
  "aria-haspopup": "menu";
  "aria-expanded": boolean;
}

export interface MenuProps {
  /** What it is a menu of. Read out. */
  label: string;
  items: readonly MenuItem[];
  /** A sentence on top. */
  note?: ReactNode;
  align?: "start" | "end";
  children: (trigger: MenuTrigger) => ReactNode;
}

const itemsOf = (menu: HTMLElement) => [
  ...menu.querySelectorAll<HTMLElement>("[role^=menuitem]"),
];

/**
 * A button's menu. The browser closes it on Escape and on a press elsewhere,
 * and gives the focus back to the button.
 */
export function Menu({
  label,
  items,
  note,
  align = "start",
  children,
}: MenuProps) {
  const id = useId();
  const triggerId = `${id}trigger`;
  const menu = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);

  const place = useCallback(() => {
    const trigger = document.getElementById(triggerId);
    if (menu.current && trigger) moveBeside(menu.current, trigger, align);
  }, [align, triggerId]);

  function onToggle({ newState }: ToggleEvent<HTMLDivElement>) {
    const opens = newState === "open";
    setOpen(opens);
    if (!opens || !menu.current) return;
    place();
    menu.current.style.opacity = "";
    const all = itemsOf(menu.current);
    const checked = all.find((item) => item.ariaChecked === "true");
    (checked ?? all.at(0))?.focus({ preventScroll: true });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!menu.current) return;
    const all = itemsOf(menu.current);
    const index = all.findIndex((item) => item === document.activeElement);
    const step: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: -1,
    };
    if (event.key in step) {
      event.preventDefault();
      all.at(step[event.key] % all.length)?.focus();
    } else if (event.key === "Tab") {
      menu.current.hidePopover();
    } else if (/^\p{L}$/u.test(event.key) && !event.ctrlKey && !event.metaKey) {
      // A letter goes to the next item that starts with it.
      event.stopPropagation();
      const letter = event.key.toLowerCase();
      [...all.slice(index + 1), ...all]
        .find((item) => item.textContent.toLowerCase().startsWith(letter))
        ?.focus();
    }
  }

  const choose = (item: MenuItem) => {
    if (item.isOff) return;
    menu.current?.hidePopover();
    item.onSelect?.();
  };

  return (
    <>
      {children({
        id: triggerId,
        popoverTarget: id,
        "aria-haspopup": "menu",
        "aria-expanded": isOpen,
      })}
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label={label}
        className="mh-float mh-menu"
        onBeforeToggle={({ newState }) => {
          // Not seen until it is in its place.
          if (newState === "open" && menu.current) {
            menu.current.style.opacity = "0";
          }
        }}
        onToggle={onToggle}
        onKeyDown={onKeyDown}
      >
        {note && (
          <p className="px-2.5 pt-1 pb-2 text-mh-sm text-mh-ink-soft">{note}</p>
        )}
        {items.map((item) => {
          const shared = {
            role: item.isChecked === undefined ? "menuitem" : "menuitemradio",
            "aria-checked": item.isChecked,
            "aria-disabled": item.isOff || undefined,
            tabIndex: -1,
            onClick: () => choose(item),
          };
          const content = (
            <>
              {item.start}
              <span className="min-w-0">
                <span className={item.isChecked ? "font-semibold" : ""}>
                  {item.label}
                </span>
                {item.hint && (
                  <small className="block text-mh-xs text-mh-ink-soft">
                    {item.hint}
                  </small>
                )}
              </span>
            </>
          );
          return item.href === undefined ? (
            <button key={item.key} type="button" {...shared}>
              {content}
            </button>
          ) : (
            <a key={item.key} href={item.href} {...shared}>
              {content}
            </a>
          );
        })}
      </div>
    </>
  );
}
