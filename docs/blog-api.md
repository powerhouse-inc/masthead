# The blog's API

Every publication's blog can be read by another site, such as one built with Next.js. It is public, needs no sign-in and only reads.

The address is `<switchboard>/graphql/masthead-blog`. The same queries work at `<switchboard>/graphql`, unless the Switchboard [refuses strangers](#a-switchboard-that-refuses-strangers).

**The promise:** fields are added, and not changed or removed. A query that works today keeps working.

A query about a blog that doesn't exist, whose Blog module is off, or that has published nothing yet, answers `null`.

## What one request can ask for

Anyone can call this API, so one request is limited. Past a limit, the field answers with the error code `BAD_USER_INPUT` and says why.

- At most 10 fields of this API, such as `mastheadArticle` under 10 aliases.
- At most 50 articles over all of them. A list counts its `first`, or 20 if left out, also when the blog has fewer; `mastheadArticle` counts as one.
- At most 5 MB of article text: what you select, as often as you select it. Lists with `html`, `markdown` and `text` of long articles may need a smaller `first`.
- The same field at most twice in one answer, under aliases.
- A blog or article slug of at most 80 characters, a tag of 200, a cursor of 1,000.

Requests can't be batched.

**When many ask at once,** some fields answer with the error code `TOO_BUSY`, and the answer has status 503 and `Retry-After`. Ask again after so many seconds. A site that keeps answers, as the example below does, seldom sees it.

## A Switchboard that refuses strangers

With `REQUIRE_AUTHENTICATED_CALLER=true`, this address has to be exempt:

```sh
REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS=/graphql/masthead-blog
```

The whole path is compared, so include the `BASE_PATH` if one is set. `/graphql` stays closed for strangers: use `/graphql/masthead-blog`.

## The publication

```graphql
query {
  mastheadBlog(slug: "the-daily") {
    slug
    name
    tagline
    language
    timezone
    siteAddress
  }
}
```

```json
{
  "data": {
    "mastheadBlog": {
      "slug": "the-daily",
      "name": "The Daily",
      "tagline": "News from the workshop",
      "language": "en",
      "timezone": "Europe/Berlin",
      "siteAddress": "https://blog.example.com/{slug}"
    }
  }
}
```

## Articles, newest first

`first` is how many: 20 if left out, at most 50. For the following page, pass `next` as `after`; it is `null` on the last page. A cursor belongs to one blog, and is not something to make up or to keep for long. `tag` leaves only the articles with that tag.

```graphql
query {
  mastheadArticles(blog: "the-daily", first: 2) {
    items {
      slug
      title
      publishedAt
    }
    next
  }
}
```

```json
{
  "data": {
    "mastheadArticles": {
      "items": [
        {
          "slug": "fresh",
          "title": "Fresh off the press",
          "publishedAt": "2027-01-14T08:00:00.000Z"
        },
        {
          "slug": "blue-pencil",
          "title": "The blue pencil",
          "publishedAt": "2027-01-12T23:30:00.000Z"
        }
      ],
      "next": "WyJ0aGUtZGFpbHkiLCJibHVlLXBlbmNpbCJd"
    }
  }
}
```

## One article

```graphql
query {
  mastheadArticle(blog: "the-daily", slug: "blue-pencil") {
    slug
    title
    excerpt
    html
    markdown
    text
    tags
    cover {
      url
      alt
      width
      height
      mimeType
    }
    author
    publishedAt
    updatedAt
    canonicalUrl
  }
}
```

```json
{
  "data": {
    "mastheadArticle": {
      "slug": "blue-pencil",
      "title": "The blue pencil",
      "excerpt": "Why blue never printed.",
      "html": "<p>Print shops marked pages in <strong>blue</strong>.</p>\n",
      "markdown": "Print shops marked pages in **blue**.",
      "text": "Print shops marked pages in blue.",
      "tags": ["printing"],
      "cover": {
        "url": "https://media.example/m/abc.jpg",
        "alt": "A press",
        "width": 1600,
        "height": 900,
        "mimeType": "image/jpeg"
      },
      "author": "Ada Lovelace",
      "publishedAt": "2027-01-12T23:30:00.000Z",
      "updatedAt": "2027-01-12T23:30:00.000Z",
      "canonicalUrl": "https://blog.example.com/blue-pencil"
    }
  }
}
```

- `html` is safe to put in a page: raw HTML in a post is escaped. Everything else is plain text, so escape it as usual.
- `canonicalUrl` is the address to name as canonical. It is the main place's when the blog has a copy, and otherwise the article's own page: on your site, once the site's address is set.
- `author` and `cover` can be `null`.
- **A cover can be a video.** Then its `mimeType` starts with `video/`, and it belongs in a `<video>`.
- Pictures and videos, also those in `html`, come from the Switchboard. Their addresses never change what they show. Once the article is taken down, they answer with 404, so a site that keeps copies should ask again now and then.
- If the publication gets another slug, the old one still answers, with the new one in `slug`. That ends only if somebody gives the old one to another publication on purpose, and that publishes something.

## Tags

```graphql
query {
  mastheadTags(blog: "the-daily") {
    tag
    count
  }
}
```

```json
{
  "data": {
    "mastheadTags": [
      { "tag": "news", "count": 25 },
      { "tag": "printing", "count": 1 }
    ]
  }
}
```

## A site with Next.js

An admin sets the site's address in Masthead, such as `https://blog.example.com/{slug}`. From then on teasers, copies and feeds link to your site.

**Masthead calls your site** when an article goes out, changes or is taken down, if the admin has set an address for that, such as `https://blog.example.com/api/masthead`. The header `X-Masthead-Signature` is `sha256=` and the HMAC-SHA-256 of the raw body in hexadecimal. Masthead makes the secret and shows it to the admin once.

```json
{
  "id": "5f0c1d1e-8a43-4b0e-9d57-6b1f5a3c2e10",
  "event": "article.published",
  "blog": "the-daily",
  "slug": "blue-pencil",
  "url": "https://blog.example.com/blue-pencil",
  "at": "2027-01-12T23:30:00.000Z"
}
```

- `event` is `article.published`, `article.changed`, `article.removed`, or `blog.changed`, which has no `slug` and `url` and means all of it. There may be more one day.
- Answer with a status from 200 to 299 within 10 seconds. Otherwise Masthead tries twice more, after 10 seconds and after a minute, with the same `id`, and for `article.removed` every hour for a day. It follows no redirects.
- The body is a hint and not the article. Ask the API for what is there now.

**Teasers wait for your site.** Masthead loads the article's address there until it answers without an error, for up to 10 minutes, and then asks an editor. A site that lets only browsers in, or is slow to build, holds back teasers, but not the article: the API has it before the call.

The App Router example below needs three settings:

```sh
MASTHEAD_URL=https://switchboard.example.com/graphql/masthead-blog
MASTHEAD_BLOG=the-daily
MASTHEAD_SECRET=a-long-random-secret
```

The pages are built when they are asked for, so the Switchboard doesn't have to answer during `next build`. An error is never kept: fetch without Next's cache inside `unstable_cache`, and throw on `errors`, which come with status 200. Keep a root `app/layout.tsx`, as every Next.js app has. To show pictures with `next/image` instead of `img`, allow the Switchboard in `images.remotePatterns`.

`lib/masthead.ts`

```ts
import { unstable_cache } from "next/cache";

const URL = process.env.MASTHEAD_URL!; // https://<switchboard>/graphql/masthead-blog
export const BLOG = process.env.MASTHEAD_BLOG!; // the publication's slug

export interface Article {
  slug: string;
  title: string;
  excerpt: string;
  html: string;
  cover: {
    url: string;
    alt: string;
    width: number;
    height: number;
    mimeType: string;
  } | null;
  author: string | null;
  publishedAt: string;
  canonicalUrl: string;
}

export class MastheadError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

// Throws on any error, so that none is kept: GraphQL errors come with status
// 200, and Next would keep such an answer like any other.
async function ask(query: string, variables: Record<string, unknown>) {
  const response = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
  });
  const { data, errors } = await response.json();
  // A refusal or a proxy's error can be JSON without `errors`.
  if (!response.ok || errors || !data) {
    throw new MastheadError(
      errors?.[0]?.message ?? `Masthead answered ${response.status}`,
      errors?.[0]?.extensions?.code,
    );
  }
  return data;
}

// Good answers are kept until Masthead calls, and for an hour at most.
const kept = unstable_cache(ask, ["masthead"], {
  revalidate: 3600,
  tags: ["masthead"],
});

export function masthead<T>(
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  return kept(query, { blog: BLOG, ...variables });
}
```

`app/page.tsx`

```tsx
import Link from "next/link";
import { notFound } from "next/navigation";
import { masthead, MastheadError, type Article } from "../lib/masthead";

function list(after?: string) {
  return masthead<{
    mastheadArticles: {
      items: Pick<Article, "slug" | "title" | "excerpt">[];
      next: string | null;
    } | null;
  }>(
    `query ($blog: String!, $after: String) {
      mastheadArticles(blog: $blog, after: $after) {
        items { slug title excerpt }
        next
      }
    }`,
    { after },
  );
}

export default async function Index({
  searchParams,
}: {
  searchParams: Promise<{ after?: string | string[] }>;
}) {
  const { after } = await searchParams;
  const { mastheadArticles: page } = await list(
    typeof after === "string" ? after : undefined,
  ).catch((error) => {
    // Not a cursor, as in a mistyped link: show the first page.
    if (error instanceof MastheadError && error.code === "BAD_USER_INPUT") {
      return list();
    }
    throw error;
  });
  if (!page) notFound();

  return (
    <main>
      {page.items.map((article) => (
        <article key={article.slug}>
          <h2>
            <Link href={`/${article.slug}`}>{article.title}</Link>
          </h2>
          <p>{article.excerpt}</p>
        </article>
      ))}
      {page.next && <Link href={`/?after=${page.next}`}>Older articles</Link>}
    </main>
  );
}
```

`app/[slug]/page.tsx`

```tsx
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { masthead, type Article } from "../../lib/masthead";

type Props = { params: Promise<{ slug: string }> };

async function get(params: Props["params"]) {
  const { slug } = await params;
  const { mastheadArticle } = await masthead<{
    mastheadArticle: Article | null;
  }>(
    `query ($blog: String!, $slug: String!) {
      mastheadArticle(blog: $blog, slug: $slug) {
        slug title excerpt html author publishedAt canonicalUrl
        cover { url alt width height mimeType }
      }
    }`,
    { slug },
  );
  return mastheadArticle ?? notFound();
}

// Build each article's page on its first visit, and keep it.
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const article = await get(params);
  return {
    title: article.title,
    description: article.excerpt,
    alternates: { canonical: article.canonicalUrl },
    openGraph: {
      type: "article",
      images: article.cover?.mimeType.startsWith("image/")
        ? [article.cover]
        : [],
    },
  };
}

export default async function Page({ params }: Props) {
  const article = await get(params);
  return (
    <article>
      <h1>{article.title}</h1>
      <p>
        {article.author}{" "}
        <time dateTime={article.publishedAt}>
          {new Date(article.publishedAt).toLocaleDateString("en", {
            dateStyle: "long",
          })}
        </time>
      </p>
      {article.cover?.mimeType.startsWith("image/") && (
        <img
          src={article.cover.url}
          alt={article.cover.alt}
          width={article.cover.width}
          height={article.cover.height}
        />
      )}
      {article.cover?.mimeType.startsWith("video/") && (
        <video
          src={article.cover.url}
          aria-label={article.cover.alt}
          controls
        />
      )}
      {/* Masthead's HTML is safe: raw HTML in a post is escaped. */}
      <div dangerouslySetInnerHTML={{ __html: article.html }} />
    </article>
  );
}
```

`app/api/masthead/route.ts`

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";

/** Masthead calls this when an article goes out, changes or is taken down. */
export async function POST(request: Request) {
  const secret = process.env.MASTHEAD_SECRET;
  if (!secret) return new Response("No secret set", { status: 500 });

  // The signature is of the bytes as they arrived, so read them unparsed.
  const body = Buffer.from(await request.arrayBuffer());
  const expected = Buffer.from(
    `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
  );
  const given = Buffer.from(request.headers.get("x-masthead-signature") ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return new Response("Wrong signature", { status: 401 });
  }

  // Every answer and every page: the article, the index and any list it is in.
  revalidateTag("masthead", { expire: 0 });
  revalidatePath("/", "layout");
  return Response.json({ revalidated: true });
}
```
