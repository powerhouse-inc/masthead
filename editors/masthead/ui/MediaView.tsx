import { useEffect, useState } from "react";
import type { PostState } from "../lib/newsroom.js";
import { useReady } from "../lib/use-newsroom.js";
import { useLoaded } from "./use-loaded.js";

type Media = PostState["media"][number];

/** An image or video of a post, as it goes out. */
export function MediaView({ media }: { media: Media }) {
  const { loadMedia } = useReady();
  const { ref, alt, kind, width, height } = media;
  const [found, setFound] = useState<{ ref: string; address: string | null }>();
  useEffect(() => {
    let isWanted = true;
    void loadMedia(ref).then((answer) => {
      if (!isWanted) return;
      setFound({ ref, address: answer.ok ? answer.value : null });
    });
    return () => {
      isWanted = false;
    };
  }, [ref, loadMedia]);

  const address = found?.ref === ref ? found.address : undefined;
  const { state, onLoad, onError } = useLoaded(address);
  // Only what can be seen can be approved, and an address shows nothing yet.
  const seen = state === "there" || undefined;
  const shape = { aspectRatio: `${width ?? 4} / ${height ?? 3}` };
  if (state === "broken") {
    return (
      <p className="mh-media p-3 text-mh-sm text-mh-red" style={shape}>
        This {kind === "IMAGE" ? "image" : "video"} didn’t load, so you can’t
        see what you would approve. Reload the page.
      </p>
    );
  }
  if (!address) {
    return (
      <div
        className="mh-media"
        role="img"
        aria-label={alt}
        data-kind={kind}
        style={shape}
      />
    );
  }
  return kind === "IMAGE" ? (
    <img
      className="mh-media"
      data-seen={seen}
      src={address}
      alt={alt}
      style={shape}
      onLoad={onLoad}
      onError={onError}
    />
  ) : (
    <video
      className="mh-media"
      data-seen={seen}
      src={address}
      aria-label={alt}
      controls
      // Its first picture and its length, without the rest.
      preload="metadata"
      style={shape}
      onLoadedMetadata={onLoad}
      onError={onError}
    />
  );
}
