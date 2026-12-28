/**
 * The newsroom on Masthead's API, for one person and one publication. It knows
 * nothing of React, Connect or a window: what it needs of them is handed in.
 * `docs/page-api.md` is what it goes by.
 *
 * It works as long as somebody has subscribed to it, and asks nothing before.
 */
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { RoomAnswer } from "../../../../lib/page-copy.js";
import type {
  NewDrive,
  NewPublication,
  Newsroom,
  Snapshot,
} from "../newsroom.js";
import { withOneOrigin } from "../once.js";
import { mediaQuestions } from "./ai-media.js";
import { textQuestions } from "./ai-writing.js";
import { createApi, type Desk, type Fetch } from "./api.js";
import { aiActions } from "./asking-ai.js";
import { explainWith, type Closed } from "./closed.js";
import { createFiles, type FilesOptions } from "./files.js";
import { deliveryActions, planActions } from "./planning.js";
import type { Keeping } from "./kept-copy.js";
import { createPresence } from "./presence.js";
import { CREATE_PUBLICATION, OUTSIDE_IMAGE, ROOM } from "./queries.js";
import { createReady } from "./ready.js";
import { reviewActions } from "./reviewing.js";
import { refusalFrom } from "./refusing.js";
import { PATIENCE, untilAnswered } from "./sending.js";
import { createServerClock } from "./server-clock.js";
import { publicationActions } from "./settling.js";
import { createWatch, type Attention } from "./watch.js";
import { createWork } from "./work.js";
import { writingActions } from "./writing.js";

export interface LiveOptions extends Pick<FilesOptions, "put" | "measure"> {
  /** Of the Switchboard that the drive comes from, without a slash at the end. */
  base: string;
  driveId: string;
  desk: Desk;
  /** What the channels can be. */
  modules: readonly IntegrationModule[];
  attention: Attention;
  signIn: () => void;
  fetch?: Fetch;
  /** The device's clock. */
  now?: () => number;
  /** Where the copy stays for the next visit. */
  keeping?: Keeping;
  /** Where the tab keeps the origin of a publication that is being made. */
  store?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
}

export interface LiveNewsroom extends Newsroom {
  /**
   * The person has gone, or has left this publication: it ends all that is on
   * its way, and nothing stays on the page. What is on the device goes with
   * `tidyCopies`, once it is clear who is here.
   */
  close(): void;
}

export function createLiveNewsroom(options: LiveOptions): LiveNewsroom {
  const { base, driveId, desk, modules, attention, signIn, store } = options;
  const { now: deviceTime = Date.now, put, measure } = options;
  const now = () => performance.now();
  const api = createApi({ base, driveId, desk, fetch: options.fetch });
  const clock = createServerClock(deviceTime);
  const listeners = new Set<() => void>();
  let last: Snapshot = { status: "loading" };

  const watch = createWatch({
    ...{ address: desk.address, clock, attention, now, changed },
    ask: (question, limit) =>
      api.call<RoomAnswer>(ROOM, { driveId, ...question }, { limit }),
    explain: explainWith(api, deviceTime),
    recheck: () => desk.recheck(),
    keeping: options.keeping,
  });
  const work = createWork({ api, watch, clock, now });
  const files = createFiles({ api, watch, now, put, measure });
  const presence = createPresence(
    api,
    () => watch.isConfirmed() && watch.isOnline(),
  );

  const readyOf = createReady({
    modules,
    actions: {
      ...writingActions(work, files),
      ...reviewActions(work),
      ...planActions(work, modules),
      ...deliveryActions(work),
      ...publicationActions(work),
      ...aiActions(work),
      ...textQuestions(work),
      ...mediaQuestions(work, files),
    },
    loadMedia: (ref) => work.run(() => files.address(ref)),
    loadCopy: (postId, address) =>
      work.run(() =>
        files.copy(`${postId} ${address}`, (until) =>
          work.call(until, OUTSIDE_IMAGE, { postId, address }),
        ),
      ),
    loadOlder: (from) => work.run((until) => watch.older(from, until)),
    syncTime: () => watch.wake(),
    lookAt: presence.lookAt,
  });

  /** Makes one publication, however often somebody has to try. */
  const createPublication = withOneOrigin<NewPublication, NewDrive>(
    `masthead:new-publication:${base}:${desk.address}`,
    async ({ name, myName, timezone, language }, { nonce: origin }) => {
      const variables = { origin, driveId, name, timezone, language };
      const until = now() + PATIENCE;
      try {
        const value = await untilAnswered<NewDrive>(
          { watch: patient, now },
          until,
          (limit) =>
            api.call<NewDrive>(
              CREATE_PUBLICATION,
              { ...variables, me: { name: myName } },
              { limit },
            ),
        );
        // It may be in this very drive.
        watch.wake();
        return { ok: true, value };
      } catch (error) {
        const latest = () => Promise.resolve(null);
        return {
          ok: false,
          error: await refusalFrom(
            error,
            {},
            { latest, isOnline: watch.isOnline },
          ),
        };
      }
    },
    store,
  );
  /** There is no copy yet from which it could tell that the server is back. */
  const patient = {
    lost: () => undefined,
    wake: () => undefined,
    fresh: () => new Promise<void>((go) => setTimeout(go, 2000)),
  };

  const retry = () => watch.wake();
  function closedAs(closed: Closed): Snapshot {
    switch (closed.status) {
      case "signed-out":
        return { status: "signed-out", signIn };
      case "not-a-member":
        return { ...closed, address: desk.address };
      case "no-publication": {
        const { mayCreate, reason } = closed;
        return {
          ...{ status: "no-publication", reason },
          createPublication: mayCreate ? createPublication : null,
        };
      }
      default:
        return { ...closed, retry };
    }
  }

  let shown: Closed | null = null;
  function current(): Snapshot {
    const copy = watch.copy();
    if (copy) {
      return readyOf(copy, {
        ...{ online: watch.isOnline(), offset: clock.shown() },
        asOf: watch.asOf(),
        trouble: watch.trouble(),
      });
    }
    const closed = watch.closed();
    if (!closed)
      return last.status === "loading" ? last : { status: "loading" };
    // The same object as long as nothing has changed.
    if (closed === shown && last.status === closed.status) return last;
    shown = closed;
    return closedAs(closed);
  }
  function changed() {
    const next = current();
    if (next === last) return;
    last = next;
    for (const listener of listeners) listener();
  }

  let isOver = false;
  return {
    isOver: () => isOver,
    snapshot: () => last,
    subscribe(onChange) {
      listeners.add(onChange);
      watch.look(true);
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0) watch.look(false);
      };
    },
    close() {
      isOver = true;
      presence.stop();
      options.keeping?.stop();
      watch.forget();
      files.forget();
      changed();
    },
  };
}
