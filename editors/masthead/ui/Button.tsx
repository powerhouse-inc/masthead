import {
  createContext,
  useContext,
  useEffect,
  useId,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
} from "react";
import { Icon, type IconName } from "./icons.js";

export type ButtonLook = "line" | "solid" | "quiet" | "blue";

interface Shared {
  /** `solid` for the one next step, `blue` for what isn't approved yet. */
  look?: ButtonLook;
  icon?: IconName;
  /** Lets a long name take several lines. */
  wrap?: boolean;
}

export interface ButtonProps
  extends Shared, ButtonHTMLAttributes<HTMLButtonElement> {
  /** It is at work. It keeps its place and its focus, and can't be pressed. */
  busy?: boolean;
  /** What to say instead if that takes a while, such as `Approving`. */
  busyLabel?: string;
  /** Why it can't be pressed now. Shown below it, and read out with it. */
  why?: string | null;
  /**
   * It decides something about what is on the screen. So it waits as long as
   * there may be news, and says so. See `WaitsContext`.
   */
  decides?: boolean;
}

/** Why nothing can be decided right now, or null. */
export const WaitsContext = createContext<string | null>(null);
export const useWaits = (): string | null => useContext(WaitsContext);

/** An answer that comes at once needs no words in between. */
const SLOW = 400;

function useIsSlow(isBusy: boolean): boolean {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    if (!isBusy) return;
    const timer = setTimeout(() => setSlow(true), SLOW);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [isBusy]);
  return isSlow;
}

export function Button({
  look = "line",
  icon,
  wrap,
  busy = false,
  busyLabel,
  why: own,
  decides = false,
  children,
  onClick,
  type = "button",
  ...rest
}: ButtonProps) {
  const reason = useId();
  const waits = useWaits();
  const isWaiting = decides && !own && waits !== null;
  // Most of the time the news is here before anybody could read that.
  const isLong = useIsSlow(isWaiting);
  const why = isWaiting && isLong ? waits : own;
  const isBlocked = busy || isWaiting || Boolean(why);
  const isSlow = useIsSlow(busy);
  const button = (
    <button
      {...rest}
      type={isBlocked ? "button" : type}
      className="mh-btn"
      data-look={look}
      data-wrap={wrap || undefined}
      data-busy={busy || undefined}
      aria-busy={busy || undefined}
      aria-disabled={isBlocked || undefined}
      aria-describedby={why ? reason : rest["aria-describedby"]}
      onClick={isBlocked ? undefined : onClick}
    >
      {icon && <Icon name={icon} />}
      {isSlow && busyLabel ? busyLabel : children}
    </button>
  );
  // The same around it all the time, or the button would lose its focus.
  if (!why && !decides) return button;
  return (
    <span className="grid justify-items-start gap-1.5">
      {button}
      {why && (
        <span id={reason} className="text-mh-sm text-mh-ink-soft">
          {why}
        </span>
      )}
    </span>
  );
}

export interface LinkButtonProps
  extends Shared, AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  /** Opens another site, in a tab of its own. */
  away?: boolean;
}

/** Looks like a button and leads somewhere. */
export function LinkButton({
  look = "line",
  icon,
  wrap,
  away,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <a
      {...rest}
      {...(away ? { target: "_blank", rel: "noreferrer" } : {})}
      className="mh-btn"
      data-look={look}
      data-wrap={wrap || undefined}
    >
      {icon && <Icon name={icon} />}
      {children}
    </a>
  );
}

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> {
  icon: IconName;
  /** What it does. Read out, and shown on hover. */
  label: string;
}

export function IconButton({ icon, label, ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      className="mh-iconbtn"
      aria-label={label}
      title={label}
    >
      <Icon name={icon} />
    </button>
  );
}
