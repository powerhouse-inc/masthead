/**
 * The app with the sample, without Connect. The address says what to show:
 * `?state=empty&as=dario&theme=dark`. The palette switches while it runs.
 * `?as=noor&with=dario` shows two people in one newsroom, side by side.
 */
import { initTheme, useTheme } from "@powerhousedao/reactor-browser";
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "../App.js";
import type { Command } from "../lib/commands.js";
import type { MemoryNewsroom } from "../lib/memory-newsroom.js";
import type { Newsroom } from "../lib/newsroom.js";
import { comingUp, runSheet } from "../lib/runsheet.js";
import { roomOf } from "../lib/room.js";
import type { Host } from "../shell/host.js";
import { Primitives } from "./Primitives.js";
import { PEOPLE } from "./sample-publication.js";
import { newsroomFor, STATES, type State } from "./states.js";

const asked = new URLSearchParams(window.location.search);
const askedState = STATES.find((state) => state === asked.get("state"));
const people = Object.keys(PEOPLE) as (keyof typeof PEOPLE)[];
const askedPerson = people.find((id) => id === asked.get("as")) ?? "noor";

/** Somebody else beside them, at a desk in the same newsroom. */
const askedOther = people.find((id) => id === asked.get("with"));

const inMemory = (newsroom: Newsroom): newsroom is MemoryNewsroom =>
  "become" in newsroom;

/** What only the dev page can do. */
function toolsFor(newsroom: Newsroom, show: (state: State) => void): Command[] {
  const others = STATES.map((state) => ({
    key: `state ${state}`,
    label: `Show the state: ${state}`,
    hint: "Dev page",
    isExtra: true,
    run: () => show(state),
  }));
  if (!inMemory(newsroom)) return others;
  const { publication } = newsroom.snapshot();
  return [
    ...publication.state.members.map(({ id, name }) => ({
      key: `as ${id}`,
      label: `Continue as ${name}`,
      hint: "Dev page",
      run: () => newsroom.become(id),
    })),
    {
      key: "jump",
      label: "Jump to 10 seconds before the next one goes out",
      hint: "Dev page",
      isExtra: true,
      run() {
        const ready = newsroom.snapshot();
        const now = Date.now() + ready.offset;
        const all = runSheet(ready.posts, roomOf(ready));
        const next = comingUp(all, now).at(0);
        if (next) newsroom.skip(next.at - now - 10_500);
      },
    },
    {
      key: "offline",
      label: "Go offline, or back",
      hint: "Dev page",
      isExtra: true,
      run: () => newsroom.setOnline(!newsroom.snapshot().online),
    },
    {
      key: "ai",
      label: "Take the AI’s key away, or give it back",
      hint: "Dev page",
      isExtra: true,
      run: () => newsroom.setAi(!newsroom.snapshot().hasAi),
    },
    ...others,
  ];
}

function DevPage() {
  initTheme();
  const { theme, setTheme } = useTheme();
  const [newsroom, setNewsroom] = useState(() =>
    newsroomFor(askedState ?? "sample", askedPerson),
  );
  useEffect(() => {
    if (!inMemory(newsroom)) return;
    Object.assign(window, { newsroom });
    return newsroom.start();
  }, [newsroom]);
  const host = useMemo<Host>(() => {
    const show = (state: State) => setNewsroom(newsroomFor(state, askedPerson));
    return {
      isDark: theme === "dark",
      setDark: (isDark) => setTheme(isDark ? "dark" : "light"),
      openDrive: () => {
        if (asked.has("no-drive")) return Promise.reject(new Error("No drive"));
        show("empty");
        return Promise.resolve();
      },
      extras: toolsFor(newsroom, show),
    };
  }, [theme, setTheme, newsroom]);
  const other = useMemo(
    () =>
      askedOther && inMemory(newsroom) ? newsroom.deskOf(askedOther) : null,
    [newsroom],
  );
  if (!other) return <App newsroom={newsroom} host={host} />;
  Object.assign(window, { other });
  return (
    <div className="grid h-full grid-cols-2 gap-1 bg-black">
      <App newsroom={newsroom} host={host} />
      <App newsroom={other} host={host} />
    </div>
  );
}

/** Where Connect keeps it, too. */
const THEME = "ph:theme";
const theme = asked.get("theme");
if (theme === "dark" || theme === "light") {
  document.documentElement.classList.toggle("dark", theme === "dark");
  localStorage.setItem(THEME, theme);
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {asked.has("primitives") ? <Primitives /> : <DevPage />}
  </StrictMode>,
);
