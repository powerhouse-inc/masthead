/** The frame around images, and the small pictures to choose from. */
import type { DragEvent, ReactNode } from "react";

export const Section = ({
  title,
  action,
  onDrop,
  children,
}: {
  title: string;
  action?: ReactNode;
  onDrop?: (event: DragEvent) => void;
  children: ReactNode;
}) => (
  <section
    className="mt-8 grid gap-3 border-t-[1.5px] border-mh-rule pt-4"
    aria-label={title}
    onDragOver={onDrop && ((event) => event.preventDefault())}
    onDrop={onDrop}
  >
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold">{title}</h2>
      {/* Making one with the AI stands here, too. */}
      <div className="flex flex-wrap gap-1.5">{action}</div>
    </div>
    {children}
  </section>
);

/** One of the files, or going without. */
export const Tile = ({
  isOn,
  label,
  onClick,
  children,
}: {
  isOn: boolean;
  label: string;
  onClick: () => void;
  children?: ReactNode;
}) => (
  <button
    type="button"
    className="mh-file"
    aria-pressed={isOn}
    title={label}
    onClick={() => {
      if (!isOn) onClick();
    }}
  >
    {children && <span aria-hidden="true">{children}</span>}
    <b>{label}</b>
  </button>
);
