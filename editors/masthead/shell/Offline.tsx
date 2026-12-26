import type { ReactNode } from "react";
import { useReady } from "../lib/use-newsroom.js";

/** Reading goes on without a connection, changing things doesn't. */
export function Offline() {
  const { online, warning } = useReady();
  return (
    <div role="status">
      {!online && (
        <Note>
          <b>You are offline.</b> You can go on reading, but the plan may have
          changed, and nothing you change is saved until the connection is back.
        </Note>
      )}
      {warning && <Note>{warning}</Note>}
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <p className="border-l-4 border-mh-red bg-mh-red-wash px-[calc(var(--mh-gutter)-4px)] py-2.5">
    {children}
  </p>
);
