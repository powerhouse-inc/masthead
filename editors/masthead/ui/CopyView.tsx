import { useEffect, useState } from "react";
import { hostOf } from "../lib/outside.js";
import type { OutsideImage } from "../lib/newsroom.js";
import { useReady } from "../lib/use-newsroom.js";
import { useLoaded } from "./use-loaded.js";

/** The address of Masthead's copy, once it is there. Null if it didn't load. */
export function useCopy(
  postId: string,
  { url, state }: Pick<OutsideImage, "url" | "state">,
): string | null | undefined {
  const { loadCopy } = useReady();
  const [found, setFound] = useState<{ url: string; address: string | null }>();
  const isThere = state === "COPIED";
  useEffect(() => {
    if (!isThere) return;
    let isWanted = true;
    void loadCopy(postId, url).then((answer) => {
      if (isWanted) setFound({ url, address: answer.ok ? answer.value : null });
    });
    return () => {
      isWanted = false;
    };
  }, [postId, url, isThere, loadCopy]);
  return isThere && found?.url === url ? found.address : undefined;
}

/** An image from another server as it goes out, or why it can't. */
export function CopyView({
  postId,
  image,
  alt,
}: {
  postId: string;
  image: OutsideImage;
  alt: string;
}) {
  const address = useCopy(postId, image);
  const { state, onLoad, onError } = useLoaded(address);
  const host = hostOf(image.url);
  if (address && state !== "broken") {
    return (
      <img
        className="mh-media"
        // Only what can be seen can be approved.
        data-seen={state === "there" || undefined}
        src={address}
        alt={alt}
        onLoad={onLoad}
        onError={onError}
      />
    );
  }
  const isBad = image.state === "FAILED" || state === "broken";
  return (
    <p
      className={`mh-media grid min-h-24 place-content-center p-3 text-center text-mh-sm wrap-anywhere ${isBad ? "text-mh-red" : "text-mh-ink-soft"}`}
    >
      {image.state === "FAILED"
        ? `The image from ${host} can’t be had. ${image.why ?? ""}`
        : state === "broken"
          ? "The copy didn’t load, so you can’t see what you would approve. Reload the page."
          : `Copying the image from ${host}.${image.why === null ? "" : ` ${image.why} Masthead tries again by itself.`}`}
    </p>
  );
}
