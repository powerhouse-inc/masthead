/** The sample newsroom, for the dev page and for tests. */
import {
  createMemoryNewsroom,
  type MemoryNewsroom,
} from "../lib/memory-newsroom.js";
import type { ConnectForm } from "../lib/newsroom.js";
import { rulesOf } from "../lib/standing.js";
import forms from "./connect-forms.json" with { type: "json" };
import { DAY } from "../lib/time.js";
import { busyPosts, withOlder } from "./busy.js";
import { sampleModules } from "./modules.js";
import { SAMPLE_AI } from "./sample-ai.js";
import { samplePosts } from "./sample-posts.js";
import {
  fullPublication,
  IDEAS,
  newPublication,
} from "./sample-publication.js";
import type { PEOPLE } from "./sample-publication.js";

/** When the sample's clock starts: a Tuesday, 41 minutes before a slot. */
export const SAMPLE_NOW = Date.parse("2027-01-12T09:18:47.000Z");

export type Person = keyof typeof PEOPLE;

/** In the sample, a channel has the id of its module. */
export const sampleModuleOf = (channelId: string) =>
  sampleModules.find(({ id }) => id === channelId);

/** Drawn for the prototype, for the posts that have an image. */
const PICTURED = [
  "sewing",
  "battery",
  "kettle",
  "tram",
  "cafe",
  "letter41",
  "glue",
  "solder",
  "bulb",
  "hinge",
];
const images = new Map(
  PICTURED.map((id) => [
    `attachment://v1:${id}-cover`,
    new URL(`./art/${id}.svg`, import.meta.url).href,
  ]),
);

/** In a browser, a page beside this one. */
const SIGN_IN_PAGE = import.meta.url.startsWith("http")
  ? new URL("./sign-in.html", import.meta.url).href
  : undefined;

/** Outside of a browser, nobody looks at it. */
const FILM = import.meta.url.startsWith("http")
  ? async () => (await fetch(new URL("./art/made.mp4", import.meta.url))).blob()
  : undefined;

const common = (delay: number) => ({
  images,
  modules: sampleModules,
  offset: SAMPLE_NOW - Date.now(),
  ideas: IDEAS,
  ai: { ...SAMPLE_AI, film: FILM },
  signInPage: SIGN_IN_PAGE,
  forms: forms as Record<string, ConnectForm>,
  delay,
});

export function sampleNewsroom({
  me = "noor",
  delay = 0,
}: { me?: Person; delay?: number } = {}): MemoryNewsroom {
  const publication = fullPublication();
  const rules = rulesOf(publication.state.global);
  const posts = samplePosts(rules, sampleModuleOf);
  return createMemoryNewsroom({ publication, posts, me, ...common(delay) });
}

/** With some 200 posts, of which the newest and the unfinished come at first. */
export function busyNewsroom({
  me = "noor",
  delay = 0,
}: { me?: Person; delay?: number } = {}): MemoryNewsroom {
  const publication = fullPublication();
  const state = publication.state.global;
  const rules = rulesOf(state);
  const posts = [
    ...samplePosts(rules, sampleModuleOf),
    ...busyPosts(state, rules, sampleModuleOf, SAMPLE_NOW),
  ];
  return withOlder(
    createMemoryNewsroom({ publication, posts, me, ...common(delay) }),
    SAMPLE_NOW - 28 * DAY,
    3 * delay,
  );
}

/** Right after it was set up: one person, no posts and no slots. */
export const emptyNewsroom = (delay = 0): MemoryNewsroom =>
  createMemoryNewsroom({
    publication: newPublication(),
    posts: [],
    me: "noor",
    ...common(delay),
  });
