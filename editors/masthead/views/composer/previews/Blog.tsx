/** An article on the built-in blog, by the same steps as the page itself. */
import { useMemo } from "react";
import { localeOf } from "../../../../../lib/blog/locale.js";
import { prose } from "../../../../../lib/blog/prose.js";
import { MediaView } from "../../../ui/index.js";
import { Html } from "./Html.js";
import { Nothing } from "./parts.js";
import type { PreviewProps } from "./types.js";

export function Blog({
  input: { title, excerpt, html, tags },
  media,
  publication,
  author,
  link,
  at,
}: PreviewProps) {
  const { name, slug, language, timezone } = publication;
  const locale = useMemo(
    () =>
      localeOf({
        name,
        slug: slug ?? "",
        tagline: "",
        language: language ?? "en",
        timezone: timezone ?? "UTC",
        siteAddress: null,
      }),
    [name, slug, language, timezone],
  );
  const shown = useMemo(() => prose(html, locale.words.table), [html, locale]);
  return (
    <article className="mh-pv mh-pv-blog" lang={locale.language}>
      <p className="mh-pv-band">{name}</p>
      <div className="mh-pv-page">
        <h3 dir="auto">{title.trim() || locale.words.untitled}</h3>
        {excerpt.trim() && <p className="mh-pv-stand">{excerpt}</p>}
        <p className="mh-pv-by">
          {author && (
            <span>
              {locale.words.by} {author}
            </span>
          )}
          <span className="mh-pv-soft">
            {at === null ? "No date yet" : locale.day(new Date(at))}
          </span>
        </p>
        {media && <MediaView media={media} />}
        {shown.trim() ? (
          <Html className="mh-pv-prose" html={shown} link={link} />
        ) : (
          <p className="mt-5">
            <Nothing />
          </p>
        )}
        {tags.length > 0 && (
          <ul className="mh-pv-tags">
            {tags.map((tag) => (
              <li key={tag}>{tag}</li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}
