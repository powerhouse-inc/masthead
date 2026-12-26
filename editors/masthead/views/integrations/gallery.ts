/** What the gallery shows: every place a post could go to, and how it stands. */
import type { IntegrationModule } from "../../../../integrations/types.js";
import type { Channel } from "../../lib/newsroom.js";
import { NOT_YET, NOT_YET_TEXT } from "../../lib/not-yet.js";
import { addressOf, shortAddress } from "../../lib/page-address.js";
import { channelTrouble } from "../../lib/places.js";
import type { Room } from "../../lib/room.js";

export type Category = IntegrationModule["category"];

export const CATEGORIES: readonly {
  id: Category;
  name: string;
  about: string;
}[] = [
  {
    id: "publishing",
    name: "Publishing",
    about: "Full posts. Any of these can be the main place.",
  },
  { id: "social", name: "Social", about: "Teasers and short posts." },
  {
    id: "newsletter",
    name: "Newsletter",
    about: "Goes to inboxes and can’t be taken back.",
  },
  { id: "community", name: "Community", about: "Chats and groups." },
  {
    id: "automation",
    name: "Automation",
    about: "For everything that isn’t here.",
  },
];

/** The best known first. A module that isn't in here comes last. */
const ORDER = [
  ...["blog", "substack", "wordpress", "ghost", "medium", "medium-import"],
  ...["dev", "hashnode", "x", "linkedin", "bluesky", "mastodon", "threads"],
  ...["instagram", "facebook", "mailchimp", "buttondown", "telegram"],
  ...["discord", "slack", "webhook"],
];
const rank = (moduleId: string) => {
  const index = ORDER.indexOf(moduleId);
  return index === -1 ? ORDER.length : index;
};

/** One channel, or a module that has none yet. */
export interface Cell {
  key: string;
  moduleId: string;
  /** Undefined for a place that Masthead can't post to yet. */
  module?: IntegrationModule;
  channel?: Channel;
  name: string;
}

export interface Shown {
  category: Category | "all";
  query: string;
}

export interface Group {
  id: Category;
  name: string;
  about: string;
  cells: Cell[];
}

function cellsOf(modules: readonly IntegrationModule[], room: Room) {
  const { channels } = room.publication;
  const known = modules.flatMap((module): (Cell & { in: Category })[] => {
    const start = { module, moduleId: module.id, in: module.category };
    const own = channels.filter(({ moduleId }) => moduleId === module.id);
    if (own.length === 0) {
      return [{ ...start, key: module.id, name: module.name }];
    }
    return own.map((channel) => ({
      ...start,
      key: channel.id,
      channel,
      name: channel.name,
    }));
  });
  const coming = NOT_YET.map(({ moduleId, name }) => ({
    key: moduleId,
    moduleId,
    name,
    in: "social" as const,
  }));
  return [...known, ...coming].sort(
    (one, other) => rank(one.moduleId) - rank(other.moduleId),
  );
}

/** Small letters without accents. */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function fits({ module, channel, name }: Cell, group: string, query: string) {
  const label = channel?.accountLabel ?? "";
  // A single letter is the start of a name, such as X.
  if (query.length < 2) return plain(name).startsWith(query);
  const text = [name, module?.name ?? "", label, group, module?.summary ?? ""];
  return text.some((part) => plain(part).includes(query));
}

/** The groups that have something to show. */
export function galleryOf(
  modules: readonly IntegrationModule[],
  room: Room,
  { category, query }: Shown,
): Group[] {
  const cells = cellsOf(modules, room);
  const wanted = plain(query.trim());
  return CATEGORIES.filter(({ id }) => category === "all" || id === category)
    .map((group) => ({
      ...group,
      cells: cells.filter(
        (cell) => cell.in === group.id && fits(cell, group.name, wanted),
      ),
    }))
    .filter((group) => group.cells.length > 0);
}

export interface Stand {
  text: string;
  /** Black gets posts, blue doesn't, and red needs a person. */
  mark: "on" | "off" | "trouble";
}

/** How the channel is connected, whether it is on or not. */
function connectionOf(channel: Channel, module: IntegrationModule): string {
  const { connectionState, accountLabel } = channel;
  const address = addressOf(channel);
  if (module.delivery.kind === "blog") return "built in";
  if (address) return `Published by hand on ${shortAddress(address)}`;
  if (connectionState === "NEEDS_RECONNECT") {
    return module.signIn ? "Needs a new sign-in" : "Has to be connected again";
  }
  if (connectionState === "DISCONNECTED") return "Not connected yet";
  return accountLabel ? `Connected as ${accountLabel}` : "Connected";
}

/** In a few words, how a cell stands. */
export function standOf({ module, channel }: Cell, room: Room): Stand {
  if (!module) return { text: NOT_YET_TEXT, mark: "off" };
  if (!channel) return { text: "Off", mark: "off" };
  const connection = connectionOf(channel, module);
  const isBlog = module.delivery.kind === "blog";
  if (!channel.enabled) {
    return { text: isBlog ? "Off" : `Off. ${connection}`, mark: "off" };
  }
  if (channelTrouble(channel.id, room) !== null) {
    return { text: connection, mark: "trouble" };
  }
  if (isBlog) return { text: `On, ${connection}`, mark: "on" };
  const isByHand = module.delivery.kind === "handoff";
  return { text: isByHand ? `On. ${connection}` : connection, mark: "on" };
}

export interface Count {
  /** Channels that can get a post right now. */
  ready: number;
  /** Modules that there are. */
  all: number;
  /** The names of channels that are on and can't get anything. */
  trouble: string[];
}

export function countOf(
  modules: readonly IntegrationModule[],
  room: Room,
): Count {
  const on = room.publication.channels.filter(({ enabled }) => enabled);
  const stuck = on.filter(({ id }) => channelTrouble(id, room) !== null);
  return {
    ready: on.length - stuck.length,
    all: modules.length,
    trouble: stuck.map(({ name }) => name),
  };
}

const number = new Intl.NumberFormat("en");

/** What a post for it is made of, such as `280 characters, images, video`. */
export function takesOf({ category, content, delivery }: IntegrationModule) {
  if (content.shape === "article") {
    if (delivery.kind === "handoff") return "Full posts, pasted by hand";
    return category === "newsletter" ? "Full posts, as an email" : "Full posts";
  }
  const { maxLength, unit = "characters", image, video } = content;
  return [
    maxLength === undefined
      ? "Short posts"
      : `${number.format(maxLength)} ${unit}`,
    ...(image.use === "none" ? [] : ["images"]),
    ...(video.use === "none" ? [] : ["video"]),
  ].join(", ");
}
