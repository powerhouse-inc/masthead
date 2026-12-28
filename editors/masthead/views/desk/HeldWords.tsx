/** Words of one's own that can't go into their post without oneself. */
import { hrefOf } from "../../lib/place.js";
import type { Held, Unsaved } from "../composer/open-drafts.js";
import { Versions } from "../composer/Versions.js";
import { LinkButton } from "../../ui/index.js";
import { Do, Frame, Why } from "./Row.js";

const WHY: Record<Held, string> = {
  approved:
    "The post is approved, and your change isn’t part of that. Open it, and save your change or undo it. If you save it, somebody has to approve the post again.",
  changed:
    "Somebody has changed the same text, so there are two versions. Open the post and choose.",
  closed:
    "The post can’t be changed any more, so your words aren’t in it. Open it and copy what you need.",
  gone: "The post isn’t here any more. Open it and copy what you need.",
  refused:
    "The post doesn’t take them as they are. Open it to see what is wrong.",
};

export function HeldWords({
  one: { postId, title, held, versions },
}: {
  one: Unsaved & { held: Held };
}) {
  return (
    <Frame
      when="Not saved"
      about="words of yours"
      isLate
      title={title}
      href={hrefOf("post", postId)}
    >
      <Why>{WHY[held]}</Why>
      <Versions versions={versions} />
      <Do>
        <LinkButton look="solid" href={hrefOf("post", postId)}>
          Open the post
        </LinkButton>
      </Do>
    </Frame>
  );
}
