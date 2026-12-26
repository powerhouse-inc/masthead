/** Who has which post open, in memory, and only for as long as pages say so. */

export interface Looking {
  postId: string;
  personId: string;
  isWriting: boolean;
}

/** A page says it again well before. */
export const LASTS_MS = 30_000;
/** So many pages of one person count. */
const MOST = 10;

export class Presence {
  /** By person, and then by page, the one that spoke last at the end. */
  private readonly pages = new Map<
    string,
    Map<string, Looking & { until: number }>
  >();

  /** Somebody has a post open on a page of theirs, or none any more. */
  look(
    personId: string,
    page: string,
    postId: string | null,
    isWriting: boolean,
  ): void {
    const mine =
      this.pages.get(personId) ??
      new Map<string, Looking & { until: number }>();
    mine.delete(page);
    if (postId !== null) {
      const until = Date.now() + LASTS_MS;
      mine.set(page, { postId, personId, isWriting, until });
    }
    const [oldest] = mine.keys();
    if (mine.size > MOST) mine.delete(oldest);
    if (mine.size > 0) this.pages.set(personId, mine);
    else this.pages.delete(personId);
  }

  /** What the others have open, each post once for each of them. */
  others(personId: string, isMember: (personId: string) => boolean): Looking[] {
    const found: Looking[] = [];
    for (const [who, pages] of this.pages) {
      for (const [page, { until }] of pages) {
        if (until <= Date.now()) pages.delete(page);
      }
      if (pages.size === 0) this.pages.delete(who);
      if (who === personId || !isMember(who)) continue;
      for (const { postId, isWriting } of pages.values()) {
        const same = found.find(
          (one) => one.personId === who && one.postId === postId,
        );
        if (same) same.isWriting ||= isWriting;
        else found.push({ postId, personId: who, isWriting });
      }
    }
    // Always in the same order, so that the page sees no change where none is.
    return found.sort((one, other) =>
      `${one.postId} ${one.personId}`.localeCompare(
        `${other.postId} ${other.personId}`,
      ),
    );
  }
}
