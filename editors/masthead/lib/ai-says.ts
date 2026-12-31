/** What the page says about the AI: what it costs, and why it isn't there. */
import { can } from "../../../lib/roles.js";
import { atMost } from "./money.js";
import type { AiKind, AiPrice, Ready } from "./newsroom.js";
import { adminsOf, type Room } from "./room.js";

/** Rounded down, so that nobody counts on more than there is. */
const left = (usd: number) =>
  `$${(Math.floor(usd * 100 + 1e-9) / 100).toFixed(2)}`;

const isAdmin = ({ me }: Room) => can(me.role, "manageSettings", false);

export const costSays = ({ usualUsd, maxUsd }: AiPrice): string =>
  usualUsd === null
    ? `It costs ${atMost(maxUsd)} at most.`
    : `It usually costs ${atMost(usualUsd)}, and ${atMost(maxUsd)} at most.`;

export const priceSays = (price: AiPrice): string =>
  `${costSays(price)} ${left(price.leftUsd)} of this month’s ${atMost(price.limitUsd)} is left.`;

/** Which limit is in the way, and who can change it. Null if none is. */
export function limitSays(price: AiPrice, room: Room): string | null {
  if (price.fits) return null;
  if (price.serverLimitReached) {
    const own = isAdmin(room)
      ? "you save a key of the publication’s own in the settings"
      : `${adminsOf(room)} can save a key of the publication’s own`;
    return `The budget for the AI that everybody here shares is used up for this month. Whoever runs your workspace can raise it, or ${own}.`;
  }
  const who = isAdmin(room) ? "raise it" : `ask ${adminsOf(room)} to raise it`;
  return `This month’s budget for the AI is ${atMost(price.limitUsd)}, and ${left(price.leftUsd)} of it is left. Ask for less, or ${who} in the settings.`;
}

const NONE_FOR_VIDEOS = "There is no such promise";

/** The model's sentence. On its own, the one for videos needs one before it. */
export const privacySays = (privacy: string): string =>
  privacy.startsWith(NONE_FOR_VIDEOS)
    ? `For texts and images, Masthead looks for providers that agree to keep nothing. ${privacy}`
    : privacy;

const NEEDS = {
  text: "useTextAi",
  image: "useImageAi",
  video: "useVideoAi",
} as const;

/** Why this person can't ask the AI for something now, or null if they can. */
export function whyNoAi(
  { hasAi, online }: Pick<Ready, "hasAi" | "online">,
  room: Room,
  kind: AiKind,
): string | null {
  if (!online) {
    return "You are offline, and the AI needs a connection. It is here again once you are back.";
  }
  if (!hasAi) {
    return isAdmin(room)
      ? "The AI has no key yet. Add one in the settings."
      : `The AI has no key yet. Ask ${adminsOf(room)} to add one in the settings.`;
  }
  if (!can(room.me.role, NEEDS[kind], false)) {
    return "Editors and admins can make videos, since they cost the most. Ask one of them.";
  }
  return null;
}
