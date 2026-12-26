/**
 * Where a publication's own site is, if it has one. The blog says so here: until
 * it does, every publication has the built-in one.
 */
export type SiteAddress = (publicationId: string) => Promise<string | null>;

const KEY = Symbol.for("masthead.room.site");
const holder = globalThis as { [KEY]?: SiteAddress };

export function setSiteAddress(find: SiteAddress | undefined): void {
  holder[KEY] = find;
}

export const siteAddressOf: SiteAddress = async (publicationId) =>
  (await holder[KEY]?.(publicationId)) ?? null;
