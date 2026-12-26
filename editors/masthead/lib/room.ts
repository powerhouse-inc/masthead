/** What the app's sentences are made from: names, times, rules and channels. */
import type { ModuleOf } from "../../../lib/deliveries.js";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { Channel, Me, PublicationState, Ready } from "./newsroom.js";
import { joined, timesIn, type Times } from "./time.js";

export interface Room {
  publication: PublicationState;
  me: Me;
  rules: ReviewRules;
  times: Times;
  moduleOf: ModuleOf;
  channel: (channelId: string) => Channel | undefined;
  channelName: (channelId: string) => string;
  fullName: (personId: string) => string;
  /** The first name, or `you`. */
  shortName: (personId: string) => string;
}

/** Whom to ask for what only an admin may do. */
export const adminsOf = ({ publication, shortName }: Room): string =>
  joined(
    publication.members
      .filter(({ role }) => role === "ADMIN")
      .map(({ id }) => shortName(id)),
  );

/** For a channel that isn't there any more. */
export const GONE = "a place that is gone";

const firstWord = (name: string) => name.trim().split(/\s+/)[0];

export function roomOf({
  publication: { state: publication },
  me,
  rules,
  modules,
}: Pick<Ready, "publication" | "me" | "rules" | "modules">): Room {
  const channel = (id: string) =>
    publication.channels.find((candidate) => candidate.id === id);
  const people = [...publication.members, ...publication.formerMembers];
  const fullName = (id: string) =>
    people.find((person) => person.id === id)?.name ?? "someone";
  const firstNames = publication.members.map(({ name }) => firstWord(name));

  return {
    publication,
    me,
    rules,
    times: timesIn(publication.timezone),
    moduleOf: (id) =>
      modules.find((module) => module.id === channel(id)?.moduleId),
    channel,
    channelName: (id) => channel(id)?.name ?? GONE,
    fullName,
    shortName(id) {
      if (id === me.id) return "you";
      const name = fullName(id);
      const first = firstWord(name);
      const isShared = firstNames.filter((other) => other === first).length > 1;
      return isShared ? name : first;
    },
  };
}
