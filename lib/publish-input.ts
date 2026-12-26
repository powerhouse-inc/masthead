/**
 * What one place is sent, in the form that every piece takes. The preview shows
 * a post by it, so that people approve what a piece gets, and not a text that is
 * put together elsewhere.
 */
import type { SourceOf } from "document-model";
import { pointsToMain } from "../document-models/shared/checks.js";
import type { PostState } from "../document-models/post/v1/definition.js";
import type { IntegrationModule, PublishInput } from "../integrations/types.js";
import { compose } from "./compose.js";

type State = SourceOf<typeof PostState>;
type Media = State["media"][number];

export interface Sending {
  /** The live address of the main post, for what points to it. */
  link: string | null;
  /** Where the platform loads a file from. */
  addressOf: (media: Media) => string;
  deliveryId: string;
}

export function publishInput(
  post: State,
  channelId: string,
  module: IntegrationModule,
  { link, addressOf, deliveryId }: Sending,
): PublishInput {
  const { role } = post.destinations.find(
    (destination) => destination.channelId === channelId,
  )!;
  const main = pointsToMain(role) ? link : null;
  const { media, ...text } = compose(post, channelId, module, main);
  // A copy names the post that was there first. A teaser isn't the post.
  const isCopy = role === "COPY" && module.content.canonical;
  return {
    role,
    ...text,
    ...(main !== null && { link: main }),
    ...(main !== null && isCopy && { canonicalUrl: main }),
    media: media
      ? [
          {
            url: addressOf(media),
            kind: media.kind,
            mimeType: media.mimeType,
            bytes: media.bytes,
            alt: media.alt,
            aiGenerated: media.aiGenerated,
            ...(media.width ? { width: media.width } : {}),
            ...(media.height ? { height: media.height } : {}),
          },
        ]
      : [],
    deliveryId,
  };
}
