/**
 * Where a publication's own site is, if it has one. `publishing/rooms.ts` says so
 * here.
 */
export type SiteAddress = (publicationId: string) => Promise<string | null>;

const KEY = Symbol.for("masthead.room.site");
const holder = globalThis as { [KEY]?: SiteAddress };

export function setSiteAddress(find: SiteAddress | undefined): void {
  holder[KEY] = find;
}

export const siteAddressOf: SiteAddress = async (publicationId) =>
  (await holder[KEY]?.(publicationId)) ?? null;
