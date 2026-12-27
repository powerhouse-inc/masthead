/**
 * How many things need the person in each publication, for the number on its
 * drive in Connect. Connect asks for it on its home page, too, where the app
 * itself isn't loaded, so this file stays small and imports nothing of it.
 *
 * The app tells the number for as long as it is open. After that, the last one
 * stands until the page is loaded again.
 */
import { useSyncExternalStore } from "react";

export function createCounts() {
  const counts = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    of: (driveId: string): number => counts.get(driveId) ?? 0,
    set(driveId: string, count: number) {
      if ((counts.get(driveId) ?? 0) === count) return;
      counts.set(driveId, count);
      for (const listener of [...listeners]) listener();
    },
    subscribe: (onChange: () => void) => {
      listeners.add(onChange);
      return () => void listeners.delete(onChange);
    },
  };
}

/** One for the page, shared by the app and by Connect's list of drives. */
export const needCounts = createCounts();

export const needsSay = (count: number): string =>
  count === 1 ? "1 thing needs you" : `${count} things need you`;

export const badgeOf = (count: number) =>
  count > 0 ? { count, label: needsSay(count) } : null;

export const useDriveBadge = ({ header }: { header: { id: string } }) =>
  badgeOf(
    useSyncExternalStore(needCounts.subscribe, () => needCounts.of(header.id)),
  );
