/** What stays while the screens change: the sidebar, the band and the keys. */
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { isNowhere } from "../lib/focus.js";
import type { Form } from "../lib/frame.js";
import type { Stage } from "../phone/phone-sidebar.js";
import type { Place } from "../lib/place.js";
import { titleOf } from "../lib/standing.js";
import { useReady } from "../lib/use-newsroom.js";
import { usePlace } from "../lib/use-place.js";
import { useRun } from "../lib/use-run.js";
import { useShortcuts } from "../lib/use-shortcuts.js";
import { useToaster } from "../ui/index.js";
import { loadScreens, VIEWS } from "../views/views.js";
import { Bar, TellNeeds } from "./Bar.js";
import { Drawer, PhoneDrawer } from "./Drawer.js";
import { HeroShownContext } from "./hero-shown.js";
import { Offline } from "./Offline.js";
import { Palette } from "./Palette.js";
import { Shortcuts } from "./Shortcuts.js";
import { Rail, Sidebar } from "./Sidebar.js";
import { Strip } from "./Strip.js";
import type { DrawerDoor } from "./use-drawer.js";
import { usePageKeys } from "./use-page-keys.js";

export function Shell({
  root,
  side,
  form,
  door,
  phone,
}: {
  root: RefObject<HTMLDivElement | null>;
  /** Where the sidebar goes, beside the page. Null for a moment at first. */
  side: HTMLElement | null;
  form: Form;
  door: DrawerDoor;
  /** On a phone: where the sidebar goes, over everything, and how far it is. */
  phone: {
    over: HTMLElement | null;
    stage: Stage;
    /** For the finger that pushes it away. */
    swipe: RefCallback<HTMLElement>;
  } | null;
}) {
  const place = usePlace();
  const { undoLast } = useToaster();
  const [isHeroShown, setHeroShown] = useState(place.view === "desk");
  const [open, setOpen] = useState<"palette" | "shortcuts" | null>(null);
  const openPalette = useCallback(() => setOpen("palette"), []);
  const close = useCallback(() => setOpen(null), []);
  useShortcuts(root, { openPalette, undo: undoLast });

  const main = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Page Down and the screens' keys work from the start.
  useEffect(() => {
    if (isNowhere()) main.current?.focus({ preventScroll: true });
  }, []);
  useEffect(loadScreens, []);
  const isDesk = place.view === "desk";
  const isPhone = form === "phone";
  // On a phone, the text of a post needs the room more.
  const showsStrip =
    !(isDesk && isHeroShown) && !(isPhone && place.view === "post");
  const { Component } = VIEWS[place.view];
  usePageKeys(root, scroller);

  const { isOpen: isDrawerOpen, close: closeDrawer } = door;
  // Beside the whole sidebar there is nothing to open.
  useEffect(() => {
    if (isDrawerOpen && form === "wide") closeDrawer();
  }, [isDrawerOpen, form, closeDrawer]);
  /** What the sidebar opens. From the drawer, that takes its place. */
  const show = (what: "palette" | "shortcuts") => () => {
    if (isDrawerOpen) closeDrawer();
    setOpen(what);
  };
  const does = { onFind: show("palette"), onShortcuts: show("shortcuts") };

  return (
    <>
      <Moment root={root} />
      <TellNeeds />
      {side &&
        createPortal(
          <>
            <a
              className="mh-skip"
              href="#main"
              onClick={(event) => {
                event.preventDefault();
                main.current?.focus();
              }}
            >
              Skip to the page
            </a>
            {form !== "phone" && (
              <aside className="mh-sidebar" aria-label="Sidebar">
                {form === "wide" ? (
                  <Sidebar {...does} />
                ) : (
                  <Rail {...does} onWiden={door.open} />
                )}
              </aside>
            )}
          </>,
          side,
        )}
      <Offline />
      {/* So that Page Down scrolls after a click on the band, too. */}
      <div ref={scroller} className="mh-scroll" tabIndex={-1}>
        <header
          className="mh-top mh-slab"
          data-over={isDesk || undefined}
          data-bare={(!isDesk && !showsStrip) || undefined}
        >
          {isPhone && <Bar onMenu={door.open} />}
          {showsStrip && <Strip />}
        </header>
        <Arrival place={place} main={main} scroller={scroller} />
        <main ref={main} tabIndex={-1} className="flex-1 outline-none">
          <HeroShownContext value={setHeroShown}>
            <Suspense fallback={<Loading />}>
              <Component place={place} />
            </Suspense>
          </HeroShownContext>
        </main>
      </div>
      {isDrawerOpen && !phone && form !== "wide" && (
        <Drawer {...does} door={door} />
      )}
      {phone?.over &&
        phone.stage &&
        createPortal(
          <PhoneDrawer
            {...does}
            door={door}
            stage={phone.stage}
            swipe={phone.swipe}
          />,
          phone.over,
        )}
      {open === "palette" && <Palette onClose={close} />}
      {open === "shortcuts" && <Shortcuts onClose={close} />}
    </>
  );
}

const Loading = () => (
  <p role="status" className="px-(--mh-gutter) py-6 text-mh-ink-soft">
    Loading
  </p>
);

/** In the last minute and while something goes out, the band turns black. */
function Moment({ root }: { root: RefObject<HTMLDivElement | null> }) {
  const { isMoment, payoff } = useRun();
  useLayoutEffect(() => {
    root.current?.setAttribute("data-moment", isMoment ? "live" : "");
  }, [root, isMoment]);
  return (
    <p className="sr-only" aria-live="polite">
      {payoff && `It’s out: ${titleOf(payoff.post)}`}
    </p>
  );
}

/** After a change of screens: starts at the top, and says where one is. */
function Arrival({
  place: { view, id },
  main,
  scroller,
}: {
  place: Place;
  main: RefObject<HTMLElement | null>;
  scroller: RefObject<HTMLDivElement | null>;
}): ReactNode {
  const { posts } = useReady();
  const { moveOn } = useToaster();
  const [said, setSaid] = useState("");
  const { staysPut } = VIEWS[view];
  const here = staysPut ? view : `${view} ${id}`;
  const shown = useRef(here);
  const post = posts.find((one) => view === "post" && one.id === id);
  const name = post ? titleOf(post) : VIEWS[view].name;
  useEffect(() => {
    if (shown.current === here) return;
    shown.current = here;
    scroller.current?.scrollTo(0, 0);
    main.current?.focus({ preventScroll: true });
    setSaid(name);
    if (view === "post") moveOn();
  }, [here, view, name, main, scroller, moveOn]);
  return (
    <p className="sr-only" aria-live="polite">
      {said}
    </p>
  );
}
