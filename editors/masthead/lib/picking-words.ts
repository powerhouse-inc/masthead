/** What to say of the places that somebody chooses. */
import { waitsForLink } from "../../../lib/deliveries.js";
import { stateFor } from "./blank-post.js";
import { addressOf, shortAddress } from "./page-address.js";
import type { PlaceChoice } from "./picking.js";
import { heldPlaces, whyHeld } from "./places.js";
import type { Room } from "./room.js";
import { routeOf } from "./route.js";
import { capital, delayText } from "./time.js";

/** What one has to know of a place before writing for it. */
export function aboutPlace(
  { channelId, role }: PlaceChoice,
  room: Room,
): string {
  const module = room.moduleOf(channelId);
  if (!module) return "Its integration is missing here";
  const { shape, image, video, links, canonical, audience } = module.content;
  // An account can have a limit of its own.
  const maxLength =
    module.content.maxLengthFor?.(room.channel(channelId)?.settings ?? []) ??
    module.content.maxLength;
  const needed = [
    ...(image.use === "required" ? ["an image"] : []),
    ...(video.use === "required" ? ["a video"] : []),
  ];
  const parts = [
    ...(role === "COPY"
      ? ["the full post again"]
      : shape === "article"
        ? ["the full post"]
        : []),
    ...(shape === "short" && maxLength !== undefined
      ? [
          `up to ${maxLength.toLocaleString("en-US")} ${module.content.unit ?? "characters"}`,
        ]
      : []),
    ...(needed.length > 0 ? [`needs ${needed.join(" or ")}`] : []),
    ...(role === "TEASER"
      ? [links === "clickable" ? "with the link" : "says “link in bio”"]
      : []),
    ...(role === "COPY" && canonical
      ? ["names the main one as the original"]
      : []),
    ...(audience ? ["sent as an email that can’t be taken back"] : []),
    ...(module.delivery.kind === "handoff"
      ? ["someone pastes it there by hand"]
      : []),
  ];
  return capital(parts.join(", "));
}

/** The same for the main place. */
export function aboutMain(
  channelId: string,
  /** Whether something waits for its link. */
  isAwaited: boolean,
  room: Room,
): string {
  const channel = room.channel(channelId);
  const module = room.moduleOf(channelId);
  if (!channel || !module) return "Its integration is missing here.";
  const { returnsLink, audience } = module.content;
  if (module.delivery.kind === "handoff") {
    return `Someone pastes it there at its slot.${isAwaited ? " Teasers go once the link is back." : ""}`;
  }
  const page = addressOf(channel);
  const account = page ? shortAddress(page) : channel.accountLabel;
  return [
    module.delivery.kind === "blog"
      ? "The full post, on your own blog."
      : `The full post${account ? `, at ${account}` : ""}.`,
    ...(audience ? ["Sent as an email that can’t be taken back."] : []),
    ...(returnsLink === "sometimes" && isAwaited
      ? ["If it gives no link, someone has to enter it before teasers go."]
      : []),
    ...(returnsLink === "never"
      ? ["It gives no link back, so nothing can point to it."]
      : []),
  ].join(" ");
}

/** Whether any of these waits for the main post's link. */
export const awaitsLink = (places: readonly PlaceChoice[], room: Room) =>
  places.some((one) => waitsForLink(one, room.moduleOf));

/** `30 min later`, as one of several to choose from. */
export function delayLabel(minutes: number, role: PlaceChoice["role"]): string {
  if (minutes > 0) return `${delayText(minutes)} later`;
  return role === "POST" ? "At the slot" : "At once";
}

/** Where a post with these places goes, for the slot it would get. */
export function goesTo(
  places: readonly PlaceChoice[],
  at: number,
  room: Room,
): string {
  const state = stateFor(places);
  const held = heldPlaces(state, room);
  const going = places.filter(({ channelId }) => !held.includes(channelId));
  return [
    ...(going.length > 0 ? [routeOf(stateFor(going), at, room)] : []),
    ...whyHeld(state, room),
  ].join(" ");
}
