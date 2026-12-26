/** One part of the settings: its name on the left, what belongs to it beside. */
import type { ReactNode } from "react";
import { Button } from "../../ui/index.js";

export const Part = ({
  id,
  title,
  about,
  children,
}: {
  id: string;
  title: string;
  about: ReactNode;
  children: ReactNode;
}) => (
  <section
    id={`part-${id}`}
    className="mh-part"
    aria-labelledby={`${id}-title`}
  >
    <div>
      <h2
        id={`${id}-title`}
        tabIndex={-1}
        className="mh-hl text-mh-h-md outline-none"
      >
        {title}
      </h2>
      <p className="mt-1 max-w-[52ch] text-mh-sm text-mh-ink-soft">{about}</p>
    </div>
    <div className="grid min-w-0 content-start gap-5">{children}</div>
  </section>
);

/** The end of a form: there as soon as something would change. */
export const Save = ({
  isChanged,
  isBusy,
  why,
  children = "Save",
  onReset,
}: {
  isChanged: boolean;
  isBusy: boolean;
  why?: string | null;
  children?: ReactNode;
  onReset: () => void;
}) => (
  <div className="flex flex-wrap items-start gap-2">
    <Button
      look={isChanged ? "solid" : "line"}
      type="submit"
      busy={isBusy}
      busyLabel="Saving"
      why={why ?? (isChanged ? null : "Nothing has changed.")}
    >
      {children}
    </Button>
    {isChanged && <Button onClick={onReset}>Take it back</Button>}
  </div>
);
