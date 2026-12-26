/** The images from other servers in a text, as Masthead has copied them. */
import type { OutsideImage, PostDoc } from "../lib/newsroom.js";
import { outsideIn } from "../lib/outside.js";
import { CopyView } from "../ui/index.js";

export function OutsideImages({
  post,
  outside = post.outside,
}: {
  post: PostDoc;
  /** Only these of them, where one place alone is read. */
  outside?: readonly OutsideImage[];
}) {
  const { state } = post;
  if (outside.length === 0) return null;
  const alts = new Map(outsideIn(state).map(({ url, alt }) => [url, alt]));
  const hasFailed = outside.some((one) => one.state === "FAILED");
  return (
    <section aria-label="Images from other servers" className="mt-5">
      <h3 className="font-semibold">Images from other servers</h3>
      <p className="mt-0.5 text-mh-sm text-mh-ink-soft">
        {hasFailed
          ? "The post can’t be approved while one is missing. Take it out of the text, or put in another one."
          : "Masthead keeps copies of them, and these go out."}
      </p>
      <ul className="mt-2 flex flex-wrap gap-2.5">
        {outside.map((image) => (
          <li
            key={image.url}
            // For the Composer, and for the Desk and the Board.
            data-read="outside"
            data-part={`outside:${image.url}`}
            data-see={`outside ${image.url}`}
            tabIndex={-1}
            role="group"
            aria-label={alts.get(image.url) || "Without a description"}
            className="w-60 max-w-full"
          >
            <CopyView
              postId={post.id}
              image={image}
              alt={alts.get(image.url) ?? ""}
            />
            <p className="mt-1 text-mh-xs wrap-anywhere text-mh-ink-soft">
              {image.url}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
