/**
 * What the publisher and the blog know of posts beside the documents, for the
 * pages that are open. The ledger tells the rooms of each change (`ledger.ts`).
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { createSites } from "../blog/sites.js";
import { setMayBeOut, type MayBeOut } from "../room/out.js";
import { setOutsideImages, type OutsideImage } from "../room/outside.js";
import { setSiteAddress } from "../room/site.js";
import { imagesShown } from "./image-api.js";
import type { Row } from "./ledger.js";
import type { Known } from "./results.js";
import { ledgerOf } from "./runtime.js";
import { publishingTables } from "./tables.js";

/** Whether the post is there, may be, or neither. */
export function outOn(row: Row): MayBeOut | undefined {
  // Only the blog can take back what readers have, and it has.
  if (row.off_at !== null) return undefined;
  const known =
    row.state === "known" && row.result !== null
      ? (JSON.parse(row.result) as Known)
      : undefined;
  const { channel_id: channelId, handed_at } = row;
  if (known?.kind === "sent" || known?.kind === "earlier") {
    const url = (known.kind === "sent" && known.url) || null;
    return { channelId, state: "SENT", at: known.at ?? handed_at, url };
  }
  if (row.state === "handed" && !row.unsure) {
    return { channelId, state: "SENDING", at: handed_at, url: null };
  }
  if (!row.unsure && known?.kind !== "unclear") return undefined;
  const at = row.unsure_since ?? handed_at;
  return { channelId, state: "UNCLEAR", at, url: null };
}

export function connectRooms(host: Pick<BaseSubgraph, "relationalDb">): void {
  const { relationalDb } = host;

  setMayBeOut(async (postIds) => {
    const found = new Map<string, MayBeOut[]>();
    if (postIds.length === 0) return found;
    const db = await publishingTables(relationalDb);
    const rows = await db
      .selectFrom("deliveries")
      .selectAll()
      .where("post_id", "in", postIds)
      .orderBy("channel_id")
      .execute();
    for (const row of rows) {
      const out = outOn(row);
      if (!out) continue;
      found.set(row.post_id, [...(found.get(row.post_id) ?? []), out]);
    }
    return found;
  });

  setOutsideImages(async (post, publication) => {
    const rows = await imagesShown({ post, publication }, ledgerOf(host));
    return rows.map(({ row, state }): OutsideImage => ({
      ...{ url: row.address, state },
      why: state === "FAILED" ? row.problem : null,
    }));
  });

  const sites = createSites(relationalDb);
  setSiteAddress(async (id) => (await sites.of(id))?.address ?? null);
}

export function disconnectRooms(): void {
  setMayBeOut(undefined);
  setOutsideImages(undefined);
  setSiteAddress(undefined);
}
