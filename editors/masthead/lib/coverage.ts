/**
 * Everything that an approval covers, beside the version that is approved. A
 * reviewer says yes to all of it, so all of it has to be in sight: also an
 * address, a description, or something that is no longer there. The test goes
 * through every part of `fingerprint`.
 */
import { compose } from "../../../lib/compose.js";
import { blackVersion } from "./approved.js";
import { ink } from "./ink.js";
import type { ApprovedVersion, Destination, PostDoc } from "./newsroom.js";
import type { Room } from "./room.js";
import { placesOf } from "./places.js";
import { joined } from "./time.js";

/** A text, and what is approved in its place. */
interface Compared {
  text: string;
  /** Null if nothing was approved for it. */
  approved: string | null;
}

export interface PlaceText extends Compared {
  channelId: string;
  /** Null if the channel is gone. */
  moduleId: string | null;
  name: string;
  /** What the place is for, such as `teaser`. */
  role: Compared;
  /** The whole post, not a short text. */
  isLong: boolean;
}

export interface Detail extends Compared {
  key: string;
  name: string;
}

export interface Coverage {
  /** The version whose words are black, or null. */
  version: ApprovedVersion | null;
  title: Compared;
  /** The post's own text, if none of the places shows it or its news. */
  body: Compared | null;
  places: PlaceText[];
  details: Detail[];
  /** What was approved and isn't part of the post any more. */
  gone: string[];
}

const ROLES: Record<Destination["role"], string> = {
  MAIN: "main place",
  TEASER: "teaser",
  COPY: "copy",
  POST: "stands on its own",
};

/** An image or video in words, with what it is for. */
function describe(
  { media, coverId, destinations }: ApprovedVersion,
  id: string,
  room: Room,
): string | null {
  const file = media.find((candidate) => candidate.id === id);
  if (!file) return null;
  const users = destinations
    .filter(({ mediaId }) => mediaId === id)
    .map(({ channelId }) => room.channelName(channelId));
  const uses = [
    ...(coverId === id ? ["cover"] : []),
    ...(users.length > 0 ? [`for ${joined(users.toSorted())}`] : []),
  ];
  const about = file.alt.trim() || "Without a description";
  const by = file.aiGenerated ? ", made with AI" : "";
  return `${about}${by} (${uses.join(", ") || "not used"})`;
}

const nameOf = (kind: "IMAGE" | "VIDEO") =>
  kind === "IMAGE" ? "Image" : "Video";

export function coverageOf(post: PostDoc, room: Room): Coverage {
  const { state } = post;
  const version = blackVersion(post, room.rules);
  const before = version && { ...state, ...version };

  const textIn = (from: typeof state, place: Destination): string => {
    const module = room.moduleOf(place.channelId);
    return module
      ? compose(from, place.channelId, module).markdown
      : (place.text ?? from.body);
  };
  const places = placesOf(state).map((place): PlaceText => {
    const { channelId } = place;
    const module = room.moduleOf(channelId);
    const old = before?.destinations.find((one) => one.channelId === channelId);
    const roleOf = (one: Destination) =>
      `${ROLES[one.role]}${one.withoutMedia ? ", without an image" : ""}`;
    return {
      channelId,
      moduleId: module?.id ?? null,
      name: room.channelName(channelId),
      role: { text: roleOf(place), approved: old ? roleOf(old) : null },
      text: textIn(state, place),
      approved: before && old ? textIn(before, old) : null,
      isLong: module ? module.content.shape === "article" : place.text == null,
    };
  });

  const simple = (key: string, name: string, text: string, old?: string) => ({
    key,
    name,
    text,
    approved: version ? (old ?? "") : null,
  });
  const files = state.media.map(({ id, kind }): Detail => {
    const text = describe(state, id, room) ?? "";
    const old = version && describe(version, id, room);
    return { key: id, name: nameOf(kind), text, approved: old };
  });
  const details = [
    simple("slug", "Address", state.slug ?? "", version?.slug ?? ""),
    simple("excerpt", "Summary", state.excerpt, version?.excerpt),
    simple("tags", "Tags", state.tags.join(", "), version?.tags.join(", ")),
    ...files,
  ].filter(({ text, approved }) => text !== "" || approved);

  const goneFrom = version ?? { destinations: [], media: [] };
  const gone = [
    ...goneFrom.destinations
      .filter(
        ({ channelId }) =>
          !state.destinations.some((place) => place.channelId === channelId),
      )
      .map(({ channelId }) => room.channelName(channelId)),
    ...goneFrom.media
      .filter(({ id }) => !state.media.some((file) => file.id === id))
      .map(({ kind, alt }) => {
        const about = alt.trim()
          ? ` “${alt.trim()}”`
          : " without a description";
        return `the ${nameOf(kind).toLowerCase()}${about}`;
      }),
  ];
  const title = { text: state.title, approved: version?.title ?? null };
  const body = { text: state.body, approved: version?.body ?? null };
  const isShown = places.some(
    ({ text, approved }) =>
      text === body.text && (approved === null || approved === body.approved),
  );
  // Some places show the words only, so a new link or headline is missing there.
  const isUsed = state.destinations.some(
    ({ role, text }) => text === null && role !== "TEASER",
  );
  const hasWords = body.text !== "" || Boolean(body.approved);
  const isHidden = version && isNew(body) ? !isShown : !isShown && !isUsed;
  return {
    version,
    title,
    body: hasWords && isHidden ? body : null,
    places,
    details,
    gone,
  };
}

const isNew = ({ text, approved }: Compared) => text !== approved;

const comparedIn = ({ title, body, places, details }: Coverage): Compared[] => [
  title,
  ...(body ? [body] : []),
  ...places.flatMap((place) => [place, place.role]),
  ...details,
];

/** Whether anything differs from the approved version, or there is none. */
export const hasNews = (coverage: Coverage): boolean =>
  coverage.version === null ||
  coverage.gone.length > 0 ||
  comparedIn(coverage).some(isNew);

/**
 * Whether the texts show it, in blue or struck through. More space between two
 * words is news as well, but nothing that anybody could see.
 */
export const seesNews = (coverage: Coverage): boolean =>
  coverage.version === null ||
  coverage.gone.length > 0 ||
  comparedIn(coverage).some(({ text, approved }) =>
    ink(text, approved).some((part) => part.fresh || part.gone !== ""),
  );
