/**
 * What an AI may read of Masthead's stored documents when another app reads
 * them directly. Everything private — wallet addresses, emails, keys, channel
 * settings, account labels, AI models and budgets, attachment refs — stays out.
 * If any reader isn't a member of this publication, or the type isn't open,
 * nothing comes back.
 */
import { Refusal, type BotContext, type StoredRecord } from "./agreement.js";
import {
  channelName,
  channelStateWord,
  cleanText,
  formatPlaces,
  isTypeOpen,
  loadNewsroom,
  oneLine,
  personName,
  PLACE_ROLE_WORD,
  POST_TYPE,
  PUBLICATION_TYPE,
  ROLE_WORD,
  STATUS_WORD,
  weekdayName,
  type Newsroom,
} from "./newsroom.js";

type Cleaned = Pick<StoredRecord, "id" | "name" | "state">;

function cleanPublication(
  record: StoredRecord,
  room: Newsroom,
): Cleaned | null {
  if (record.id !== room.publicationId) return null;
  const { publication } = room;
  return {
    id: record.id,
    name: cleanText(oneLine(publication.name ?? record.name)),
    state: {
      name: cleanText(oneLine(publication.name ?? "")),
      tagline: publication.tagline
        ? cleanText(oneLine(publication.tagline))
        : null,
      language: publication.language,
      timezone: room.timezone,
      styleGuide: publication.styleGuide
        ? cleanText(publication.styleGuide)
        : null,
      requiredApprovals: publication.requiredApprovals,
      allowSelfApproval: publication.allowSelfApproval,
      members: publication.members.map((member) => ({
        name: oneLine(member.name),
        role: ROLE_WORD[member.role],
      })),
      channels: publication.channels.map((channel) => ({
        name: oneLine(channel.name),
        service: channel.moduleId,
        state: channelStateWord(channel),
      })),
      weeklySlots: publication.slots.map((slot) => ({
        weekday: weekdayName(slot.weekday),
        time: slot.time,
        timezone: room.timezone,
        label: slot.label ? oneLine(slot.label) : null,
      })),
      presets: publication.presets.map((preset) => ({
        name: oneLine(preset.name),
        places: formatPlaces(
          publication,
          preset.destinations.map((d) => ({
            ...d,
            text: null,
            mediaId: null,
            withoutMedia: false,
          })),
        ),
      })),
    },
  };
}

function cleanPost(record: StoredRecord, room: Newsroom): Cleaned | null {
  const post = room.posts.find((one) => one.id === record.id);
  if (!post) return null;
  const { state } = post;
  const { publication } = room;
  return {
    id: record.id,
    name: cleanText(oneLine(state.title)) || "Untitled post",
    state: {
      title: cleanText(oneLine(state.title)),
      status: STATUS_WORD[state.status],
      author: personName(publication, state.author?.id),
      summary: cleanText(state.excerpt),
      tags: state.tags,
      brief: cleanText(state.brief),
      body: cleanText(state.body),
      publicationTimezone: room.timezone,
      timestamps: "UTC",
      scheduledFor: state.schedule?.slotAt ?? null,
      publishedAt: state.publishedAt,
      places: state.destinations.map((dest) => ({
        channel: channelName(publication, dest.channelId),
        role: PLACE_ROLE_WORD[dest.role],
        delayMinutes: dest.delayMinutes,
        ...(dest.text ? { text: cleanText(dest.text) } : {}),
      })),
      comments: state.comments.map((comment) => ({
        author: personName(publication, comment.author.id),
        at: comment.at,
        text: cleanText(comment.text),
      })),
    },
  };
}

export async function clean(
  records: readonly StoredRecord[],
  ctx: BotContext,
): Promise<Cleaned[]> {
  const relevant = records.filter(
    (record) =>
      (record.type === PUBLICATION_TYPE || record.type === POST_TYPE) &&
      isTypeOpen(ctx, record.type),
  );
  if (relevant.length === 0) return [];
  let room: Newsroom;
  try {
    room = await loadNewsroom(ctx, { from: "1970-01-01T00:00:00.000Z" });
  } catch (error) {
    if (error instanceof Refusal) return [];
    throw error;
  }
  const kept: Cleaned[] = [];
  for (const record of relevant) {
    const cleaned =
      record.type === PUBLICATION_TYPE
        ? cleanPublication(record, room)
        : cleanPost(record, room);
    if (cleaned) kept.push(cleaned);
  }
  return kept;
}
