/** What members see of the images from other servers in a post. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { requireRole } from "../access.js";
import { problem } from "../errors.js";
import {
  POST_ID,
  requirePostToRead,
  type Asking,
  type AtPost,
} from "../post-access.js";
import { MastheadImageFile, MastheadOutsideImage } from "../schema.js";
import { outsideImages, placesInReview, wantForReview } from "./images.js";
import { keyOf, type ImageRow, type Ledger } from "./ledger.js";
import { copyImages, ledgerOf } from "./runtime.js";

interface AskingForPost extends Asking {
  args: { postId: string };
}
interface AskingForImage extends Asking {
  args: { postId: string; address: string };
}

const notFound = () =>
  problem(
    "IMAGE_NOT_FOUND",
    "The post doesn't show this image, or it isn't copied. Reload the page.",
  );

/** Its images, as people review them or as they went out, without their files. */
export async function imagesShown(
  { post, publication }: Pick<AtPost, "post" | "publication">,
  ledger: Ledger,
) {
  const { header, state } = post;
  const { global } = publication.state;
  const { destinations, status } = state.global;
  const inReview = placesInReview(state.global);
  const places =
    status === "PUBLISHING" || status === "PUBLISHED"
      ? destinations.map(({ channelId }) => channelId)
      : inReview;
  const images = outsideImages(state.global, global, places);
  if (images.length === 0) return [];
  let rows = await ledger.imagesOf(header.id);
  const rowOf = ({ address }: (typeof images)[number]) =>
    rows.find(({ key }) => key === keyOf(address));
  if (inReview.length > 0 && !images.every(rowOf)) {
    // Whatever a crash has left out is made up for here.
    await wantForReview(ledger, header.id, state.global, global);
    copyImages(header.id);
    rows = await ledger.imagesOf(header.id);
  }
  return images.flatMap((image) => {
    const row = rowOf(image);
    return row ? [{ row, state: STATES[row.state] }] : [];
  });
}

/** The same with their files. */
async function imagesOf(at: AtPost, ledger: Ledger) {
  const shown = await imagesShown(at, ledger);
  const files = shown.length > 0 ? await ledger.filesOf(at.post.header.id) : [];
  return shown.map(({ row }) => {
    const file = files.find(({ name }) => name === row.name);
    return { row, answer: answerOf(row, file) };
  });
}

const STATES = {
  wanted: "COPYING",
  copied: "COPIED",
  failed: "FAILED",
} as const;

const answerOf = (
  { address, state, problem: reason, at }: ImageRow,
  file?: Awaited<ReturnType<Ledger["filesOf"]>>[number],
) => ({
  ...{ address, state: STATES[state], reason },
  copiedAt: state === "copied" ? at : null,
  mimeType: file?.mime_type ?? null,
  size: file?.bytes ?? null,
  width: file?.width ?? null,
  height: file?.height ?? null,
});

const imageAt = async (at: AtPost, ledger: Ledger, address: string) => {
  const all = await imagesOf(at, ledger);
  const found = all.find(({ row }) => row.address === address);
  if (!found) throw notFound();
  return found;
};

async function list(call: AskingForPost) {
  const at = await requirePostToRead(call, call.args.postId);
  const found = await imagesOf(at, ledgerOf(call.subgraph));
  return found.map(({ answer }) => answer);
}

async function open(call: AskingForImage) {
  const { postId, address } = call.args;
  const ledger = ledgerOf(call.subgraph);
  const at = await requirePostToRead(call, postId);
  const { row } = await imageAt(at, ledger, address);
  const file = row.name === null ? undefined : await ledger.file(row.name);
  if (file?.data == null) throw notFound();
  return { mimeType: file.mime_type, size: file.bytes, data: file.data };
}

async function tryAgain(call: AskingForImage) {
  const { postId, address } = call.args;
  const ledger = ledgerOf(call.subgraph);
  const at = await requirePostToRead(call, postId);
  const isOwn = at.post.state.global.author?.id === at.actor.id;
  requireRole(at, "editPost", isOwn);
  const { row, answer } = await imageAt(at, ledger, address);
  const again = await ledger.changeImage(row, {
    ...{ state: "wanted", problem: null, tries: 0 },
    next_at: new Date().toISOString(),
  });
  copyImages(postId);
  // There is a copy already, which stays.
  return again ? answerOf(again) : answer;
}

const ADDRESS = ph.String({
  required: true,
  description: "The `address` that `mastheadOutsideImages` gives.",
});

export const imageEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadOutsideImages", {
    description:
      "The images from other servers in a post's text, for members. Masthead copies each once the post is sent for review, or changed in it, and the copies are what goes out: show those to whoever reviews. Before that, the list is empty. A post can't be approved until all are `COPIED`: `PROBLEMS` comes, with the code `image-not-copied`. A copy is never replaced, so another picture needs another address.",
    args: { postId: POST_ID },
    type: ph.list(ph.ref(MastheadOutsideImage, { required: true }), {
      required: true,
    }),
    resolve: list,
  }),

  schema.query("mastheadOutsideImage", {
    description:
      "Masthead's copy of such an image, for members. It takes at most 8 MB.",
    args: { postId: POST_ID, address: ADDRESS },
    type: ph.ref(MastheadImageFile, { required: true }),
    resolve: open,
  }),

  schema.mutation("mastheadCopyImage", {
    description:
      "Has Masthead try again to copy an image, for whoever may change the post. If there is a copy, nothing changes.",
    args: { postId: POST_ID, address: ADDRESS },
    type: ph.ref(MastheadOutsideImage, { required: true }),
    resolve: tryAgain,
  }),
];
