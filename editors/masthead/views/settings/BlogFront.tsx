/** Beside the settings: the blog's front page, as readers see it. */
import { useMemo } from "react";
import { localeOf } from "../../../../lib/blog/locale.js";
import { titleOf } from "../../lib/standing.js";
import { useReady } from "../../lib/use-newsroom.js";

/** So many articles are enough to know it again. */
const SHOWN = 3;

export function BlogFront({
  name,
  tagline,
  language,
  timezone,
}: {
  name: string;
  tagline: string;
  language: string;
  timezone: string;
}) {
  const { posts } = useReady();
  const locale = useMemo(
    () =>
      localeOf({
        name,
        slug: "",
        tagline,
        language,
        timezone,
        siteAddress: null,
      }),
    [name, tagline, language, timezone],
  );
  const articles = useMemo(
    () =>
      posts
        .flatMap((post) => {
          const { deliveries, offBlogAt } = post.state;
          const sent = deliveries.find(
            ({ channelId, status }) =>
              channelId === "blog" && status === "SENT",
          );
          return sent && offBlogAt === null
            ? [{ id: post.id, title: titleOf(post), at: Date.parse(sent.at) }]
            : [];
        })
        .toSorted((one, other) => other.at - one.at)
        .slice(0, SHOWN),
    [posts],
  );
  return (
    <figure className="mh-front">
      <figcaption className="mh-label">Your blog, as readers see it</figcaption>
      <div className="mh-pv mh-pv-blog" lang={locale.language}>
        <div className="mh-pv-band" data-front>
          <p dir="auto">{name.trim() || "Without a name"}</p>
          {tagline.trim() && <small dir="auto">{tagline}</small>}
        </div>
        <div className="mh-pv-page">
          {articles.length === 0 ? (
            <p className="mh-pv-soft">{locale.words.nothing}</p>
          ) : (
            <ul>
              {articles.map(({ id, title, at }) => (
                <li key={id}>
                  <b dir="auto">{title}</b>
                  <span className="mh-pv-soft">{locale.day(new Date(at))}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </figure>
  );
}
