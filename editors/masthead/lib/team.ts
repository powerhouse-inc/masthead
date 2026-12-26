/** What the review rules mean for the people who are here right now. */
import type { ReviewRules } from "../../../document-models/post/approval.js";
import type { Room } from "./room.js";
import { joined } from "./time.js";

/** Everybody whose approval counts for a post that this person wrote alone. */
export const approversFor = (
  authorId: string,
  { reviewers, allowSelfApproval }: ReviewRules,
): string[] => reviewers.filter((id) => allowSelfApproval || id !== authorId);

export interface TeamLine {
  text: string;
  /** Nobody can approve what they write, however long it waits. */
  isStuck: boolean;
}

const WORDS = ["no", "one", "two", "three", "four", "five"];
const inWords = (count: number) => WORDS.at(count) ?? String(count);

const either = new Intl.ListFormat("en-GB", { type: "disjunction" });

/** `Your posts`, `Mika’s and Wren’s posts`, `Noor’s posts and yours`. */
function postsOf(names: readonly string[]): string {
  const others = names.filter((name) => name !== "you");
  const isMine = others.length < names.length;
  if (others.length === 0) return "your posts";
  const theirs = `${joined(others.map((name) => `${name}’s`))} posts`;
  return isMine ? `${theirs} and yours` : theirs;
}

const start = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

function lineFor(names: string[], who: string[], rules: ReviewRules): TeamLine {
  const { requiredApprovals: needed, allowSelfApproval } = rules;
  const posts = postsOf(names);
  if (who.length < needed) {
    const besides = names.length === 1 ? names[0] : "the writer";
    const people = needed === 1 ? "somebody" : `${inWords(needed)} people`;
    const than = allowSelfApproval ? "" : ` besides ${besides}`;
    const there =
      who.length === 0
        ? "there is nobody"
        : `there ${who.length === 1 ? "is" : "are"} ${inWords(who.length)}`;
    return {
      text: `Nobody could approve ${posts}: they need ${people}${than}, and ${there}.`,
      isStuck: true,
    };
  }
  if (needed === 1 && who.length === 1 && who[0] === names[0]) {
    const text =
      names[0] === "you"
        ? "You can approve your own posts."
        : `${names[0]} can approve their own posts.`;
    return { text, isStuck: false };
  }
  const all =
    who.length === needed
      ? joined(who)
      : needed === 1
        ? either.format(who)
        : `${inWords(needed)} of ${joined(who)}`;
  return { text: start(`${posts} need ${all}.`), isStuck: false };
}

/** A line for all whose posts go to the same people, the stuck ones first. */
export function teamSays({ publication, rules, shortName }: Room): TeamLine[] {
  const groups = new Map<string, { names: string[]; who: string[] }>();
  for (const { id } of publication.members) {
    const who = approversFor(id, rules);
    const isStuck = who.length < rules.requiredApprovals;
    const key = isStuck ? `stuck ${who.length}` : who.join(" ");
    const group = groups.get(key) ?? { names: [], who: who.map(shortName) };
    group.names.push(shortName(id));
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ names, who }) => lineFor(names, who, rules))
    .toSorted((one, other) => Number(other.isStuck) - Number(one.isStuck));
}
