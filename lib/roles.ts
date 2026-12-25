/** Who may do what. The API enforces it, and the app shows only what works. */
import type { SourceOf } from "document-model";
import type { Role as RoleEnum } from "../document-models/publication/v1/definition.js";

export type Role = SourceOf<typeof RoleEnum>;

export type Action =
  | "createPost"
  | "editPost"
  /** Also withdrawing it. */
  | "submitPost"
  | "comment"
  | "removeComment"
  | "useTextAi"
  | "useImageAi"
  | "useVideoAi"
  | "review"
  | "schedule"
  | "publishNow"
  /** Retry, confirm, skip, or change a refused text. */
  | "handleDelivery"
  | "takeOffBlog"
  | "archive"
  | "manageSettings"
  /** Also presets. */
  | "manageSlots"
  | "manageChannels"
  | "manageMembers";

/** For each action, the least role that may do it, and on whose things. */
const NEEDS: Record<Action, "anyone" | "own" | "editor" | "admin"> = {
  createPost: "anyone",
  comment: "anyone",
  useTextAi: "anyone",
  useImageAi: "anyone",
  editPost: "own",
  submitPost: "own",
  removeComment: "own",
  useVideoAi: "editor",
  review: "editor",
  schedule: "editor",
  publishNow: "editor",
  handleDelivery: "editor",
  takeOffBlog: "editor",
  archive: "editor",
  manageSettings: "admin",
  manageSlots: "admin",
  manageChannels: "admin",
  manageMembers: "admin",
};

/**
 * Whether someone with this role may do it. `own` says whether the post, or the
 * comment to remove, is theirs.
 */
export function can(role: Role, action: Action, own: boolean): boolean {
  if (role === "ADMIN") return true;
  const needs = NEEDS[action];
  if (needs === "admin") return false;
  return role === "EDITOR" || needs === "anyone" || (needs === "own" && own);
}
