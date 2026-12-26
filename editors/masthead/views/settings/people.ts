/** The members in words: what each role may do, and how an address is read. */
import type { Role } from "../../../../lib/roles.js";
import type { PostDoc } from "../../lib/newsroom.js";

export const ROLES: readonly { id: Role; name: string; may: string }[] = [
  {
    id: "AUTHOR",
    name: "Author",
    may: "Writes posts of their own, submits them, and comments on every post.",
  },
  {
    id: "EDITOR",
    name: "Editor",
    may: "Edits and reviews every post, plans and publishes them, and deals with what fails.",
  },
  {
    id: "ADMIN",
    name: "Admin",
    may: "Does everything an editor does, and changes settings, channels, members and the AI’s budget.",
  },
];

export const roleOf = (id: Role) => ROLES.find((role) => role.id === id)!;

/** `an editor`, for the middle of a sentence. */
export const asRole = (id: Role) => `an ${roleOf(id).name.toLowerCase()}`;

/** A wallet address as people compare it: its start and its end. */
export const shortWallet = (id: string): string =>
  /^0x[0-9a-f]{40}$/.test(id) ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;

/** The posts that they started and that aren't out yet. */
export const openPostsOf = (posts: readonly PostDoc[], id: string) =>
  posts.filter(
    ({ state }) =>
      state.author?.id === id &&
      !["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(state.status),
  );
