/** The frame of everything that needs a person: when, what, and what to do. */
import type { ReactNode } from "react";

interface FrameProps {
  /** The one thing that matters about the time, such as `27 min`. */
  when: string;
  about: string;
  isLate?: boolean;
  title: string;
  href: string;
  children: ReactNode;
}

export const Frame = ({
  when,
  about,
  isLate,
  title,
  href,
  children,
}: FrameProps) => (
  <li className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 border-t-[1.5px] border-mh-rule py-4 mh-narrow:grid-cols-[82px_minmax(0,1fr)]! mh-phone:grid-cols-1! mh-phone:gap-y-1.5!">
    <p
      className={`font-mh-head text-mh-h-md leading-[1.05] ${isLate ? "text-mh-red" : ""}`}
    >
      {when}
      <small className="mt-1 block font-mh-text text-mh-xs leading-[1.3] text-mh-ink-soft mh-phone:ml-1.5! mh-phone:inline!">
        {about}
      </small>
    </p>
    <div className="min-w-0">
      <h3 dir="auto" className="mh-hl text-mh-h-md wrap-anywhere">
        <a className="underline-offset-3 hover:underline" href={href}>
          {title}
        </a>
      </h3>
      {children}
    </div>
  </li>
);

export const Why = ({ children }: { children: ReactNode }) => (
  <p className="mt-1 max-w-[64ch] text-pretty">{children}</p>
);
export const Do = ({ children }: { children: ReactNode }) => (
  <div className="mt-2.5 flex flex-wrap items-start gap-2">{children}</div>
);

/** What a reviewer has written. */
export const Quote = ({ children }: { children: string }) => (
  <blockquote className="mt-2 max-w-[62ch] border-l-4 border-mh-red py-0.5 pl-3 wrap-anywhere whitespace-pre-line">
    {children}
  </blockquote>
);
