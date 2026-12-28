/** On the Desk: the videos that the AI makes, and those that wait there. */
import { aiDoor } from "../../../lib/ai-door.js";
import { videoSays } from "../../../lib/ai-news.js";
import { hrefOf } from "../../../lib/place.js";
import { quoted } from "../../../lib/standing.js";
import { useReady } from "../../../lib/use-newsroom.js";
import { useVideos } from "../drafts.js";

export function DeskVideos() {
  const { posts } = useReady();
  const [videos] = useVideos();
  const rows = videos.flatMap((video) => {
    const post = posts.find(({ id }) => id === video.postId);
    return post ? [{ video, post }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="mh-videos" className="mt-6">
      <h2 id="mh-videos" className="mh-hl text-mh-h-md">
        Videos from the AI
      </h2>
      <ul className="mt-3 grid gap-2 border-t-[1.5px] border-mh-rule py-4">
        {rows.map(({ video, post }) => (
          <li key={video.id}>
            {videoSays(video, quoted(post))}{" "}
            <a
              className="mh-link"
              href={hrefOf("post", post.id)}
              aria-label={`See the video for ${quoted(post)}`}
              onClick={() => aiDoor.open(post.id, "video")}
            >
              See it
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
