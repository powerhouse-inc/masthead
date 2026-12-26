/** The tray of whoever is here, for screens. */
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { can } from "../../../lib/roles.js";
import { forTheTab, onDevice } from "./device.js";
import type { Answer, CreatedPost } from "./newsroom.js";
import { createMade } from "./made.js";
import { createOutbox } from "./outbox.js";
import { hrefOf } from "./place.js";
import { createTray, dropIdea, typeLine, type TrayStore } from "./tray.js";
import { undoneFor } from "./said.js";
import { ideaSays } from "./tray-words.js";
import { useMounted } from "./use-mounted.js";
import { useAct, useLatest, useReady, useRoom } from "./use-newsroom.js";
import { isHere } from "./use-place.js";
import { useToaster } from "../ui/Toasts.js";
import { createKeeper, openSession, TRAY } from "../views/composer/keeper.js";

/** One for each person and publication, as long as the page is there. */
const trays = new Map<string, TrayStore>();

let page: ReturnType<typeof openSession> | null = null;

function trayOf(publicationId: string, personId: string): TrayStore {
  const key = `masthead:tray:${publicationId}:${personId}`;
  const known = trays.get(key);
  if (known) return known;
  page ??= openSession();
  const keeper = createKeeper({
    storage: onDevice,
    publicationId,
    personId,
    ...page,
  });
  const made = createMade(
    onDevice,
    `masthead:made:${publicationId}:${personId}`,
  );
  const tray = createTray(forTheTab, key, keeper.small(...TRAY), made);
  trays.set(key, tray);
  return tray;
}

export function useTray() {
  const { publication } = useReady();
  const { me } = useRoom();
  const latest = useLatest();
  const tray = trayOf(publication.id, me.id);
  const outbox = useMemo(
    () => createOutbox(latest, tray, me.id),
    [latest, tray, me.id],
  );
  /** Nobody hears what becomes of somebody else's words. */
  const isOwn = useCallback(() => {
    const now = latest();
    return now.status === "ready" && now.me.id === me.id;
  }, [latest, me.id]);
  const all = useSyncExternalStore(tray.subscribe, tray.get);
  return { ...all, tray, outbox, isOwn, isKept: tray.isKept() };
}

/**
 * For a screen that shows what was begun: tabs may have been closed since this
 * page was opened. Where no page can tell whether another one is open, only a
 * new page takes something over.
 */
export function useLeftInTabs(tray: TrayStore) {
  useEffect(() => {
    if ("locks" in navigator) void tray.look();
  }, [tray]);
}

/** What leads back to whatever a person has left behind. */
export const BACK = { label: "Back to it", href: hrefOf("new") };

/** Ideas: one line each, saved in the order in which they were typed. */
export function useIdeas() {
  const { ideas, line, tray, outbox, isOwn } = useTray();
  const { actions } = useReady();
  const { me } = useRoom();
  const { say } = useToaster();
  const { act } = useAct();
  const isMounted = useMounted();

  /** Says how it ended, also to somebody who has gone elsewhere meanwhile. */
  async function tell(
    title: string,
    sent: Promise<Answer<CreatedPost> | null>,
  ) {
    const answer = await sent;
    if (answer === null || !isOwn()) return false;
    if (answer.ok) {
      const { postId, madeOn } = answer.value;
      const seen = { status: "IDEA", contentRevision: madeOn } as const;
      say({
        text: `“${title}” is an idea now. You find it on the board.`,
        // Only editors may put a post away again.
        undo: can(me.role, "archive", false)
          ? () =>
              void act(
                // Not once somebody has gone on with it.
                () => actions.archive(postId, { ...seen, seenReviews: 0 }),
                { done: undoneFor(`“${title}”`) },
              )
          : undefined,
      });
    } else if (!isMounted() && !isHere("new")) {
      const failed = tray.get().ideas.find((idea) => idea.title === title);
      const text = failed ? ideaSays(failed) : answer.error.message;
      say({ text, isRefusal: true, link: BACK });
    }
    return answer.ok;
  }

  return {
    /** Those that didn't get through. */
    failed: ideas.filter(({ state }) => state !== "sending"),
    sending: ideas.filter(({ state }) => state === "sending"),
    line,
    type: (text: string) => tray.set((all) => typeLine(all, text)),
    save: (title: string) => tell(title, outbox.saveIdea(title)),
    saveLine: () => tell(line.trim(), outbox.saveLine()),
    retry: (id: string, title: string) => tell(title, outbox.retryIdea(id)),
    drop: (id: string) => {
      const before = tray.get().ideas;
      tray.set((all) => dropIdea(all, id));
      const gone = before.find((idea) => idea.id === id);
      if (!gone) return;
      say({
        text: `“${gone.title}” is thrown away.`,
        undo: () =>
          tray.set((all) => ({ ...all, ideas: [...all.ideas, gone] })),
      });
    },
  };
}
