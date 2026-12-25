import type { ReactNode } from "react";

export interface EmptyStateProps {
  title?: string;
  /** What will be here, and what to do about it. */
  children: ReactNode;
  /** The next step, as a button. */
  action?: ReactNode;
}

export const EmptyState = ({ title, children, action }: EmptyStateProps) => (
  <div className="mh-empty">
    {title && <p className="mh-hl text-mh-h-lg">{title}</p>}
    <p className="max-w-[60ch]">{children}</p>
    {action}
  </div>
);
