# Masthead: design

Status: written 2026-12-25 for a one-shot build. Frank chose the name, the three core features (AI help, slots, approval), "similar to Power Chat", every integration as a module that is switched on in settings, and a UI that is striking and useful. Everything else here is the builder's call, marked **(call)** where it could reasonably have gone another way.

## Why

A team that publishes on many channels plans in one tool, writes in another, asks for approval in chat and posts by hand. Masthead puts the plan, the text, the approval and the publishing in one Powerhouse drive, with a record of who approved which words.

## Goals

- Plan and write posts with AI help, for a blog and for social channels, from one post.
- Give a post a slot. It goes online at that time without anyone present.
- Nothing goes online unless the required people approved exactly that text.
- Each integration is a module: browse it, switch it on, connect it, test it, switch it off, all in settings.
- Someone new publishes a first post in five minutes, with no integration and no AI key.

## Anti-goals

- Publishing unapproved text, or an approved post that was edited afterwards.
- Posting twice. When it is unclear whether a post went out, a person decides.
- An integration that looks connected and isn't, or a button that can't work and doesn't say why.
- AI that changes a post by itself.

## Not included

Analytics, reply inboxes, video, threads and carousels, comments on a text selection, custom blog domains, editing a post on a platform after it went out.

## Approaches considered

| Approach | Trade-off |
| --- | --- |
| **A. Masthead's API writes and publishes (chosen)** | Roles and approval are enforced on the server, as in Power Chat. The API is the largest part. |
| B. The browser writes post documents directly | Less code and works offline, but anyone who can edit a post could mark it approved. |
| C. Powerhouse workflows publish | Reuses schedules and connections, but every publication would have to build workflows before its first post. |

## Shape

A drive is a publication. The drive app **Masthead** opens it.

| Part | Name | Job |
| --- | --- | --- |
| Document | `masthead/publication` | One per drive: settings, members, slots, channels |
| Document | `masthead/post` | One per post: text, media, reviews, schedule, deliveries |
| Subgraph | `masthead-api` | All writes, permissions, AI, connections, scheduler, public blog |
| Processor | `post-index` | Tables for the scheduler and the blog; hands its write client to the API |
| Drive app | `masthead` | The UI |
| Library | `integrations/` | One folder per module, used by the API and the app |

The package is `@froid1911/masthead` from the start **(call)**: its name is part of every public URL. The API creates a server-only drive, `masthead-system`, on first use, and `post-index` runs only there, because a processor otherwise runs once per drive over everyone's posts.

## Publication

- `name`, `tagline`, `slug` (unique per Switchboard), `language`, `timezone` (IANA), `styleGuide`, `blogEnabled`.
- `requiredApprovals` (1 to 5, default 1) and `allowSelfApproval` (default off). A publication with one member is offered the switch, so a solo writer isn't stuck.
- `members`: id, name, role. The last admin can't be removed or demoted.
- `slots`: weekday, `HH:MM`, label, channel ids. They repeat weekly in the publication's time zone.
- `channels`: id, module id, name, enabled, account label, connection state (`DISCONNECTED`, `CONNECTED`, `NEEDS_RECONNECT`), non-secret settings. A module may have several channels, such as two Telegram groups.

Credentials are never in a document.

## Post

- Text: `title`, `slug`, `excerpt`, `body` (Markdown), `tags`, `cover` (attachment, with alt text), `variants` (text per channel). `brief` is planning only and never published.
- `contentRevision` goes up with every change to something that gets published, including cover, alt text and variants.
- `reviews`: reviewer, verdict, comment, the `contentRevision` it was given on, time.
- `schedule`: UTC time, slot id if it came from one, channel ids. `missedAt` when a slot passed without approval.
- `deliveries`: channel, status, link, error, attempts, time.
- `comments`, `aiAssisted`, author, timestamps.

```
IDEA -> DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHED
           ^         |            |
           |  CHANGES_REQUESTED   | any edit
           +---------+   IN_REVIEW <+            ARCHIVED from any state but PUBLISHED
```

Rules in the reducers, so they hold whoever writes:

- An approval counts only for the current `contentRevision`, once per reviewer. Editing an approved post sends it back to review.
- Requesting changes needs a comment.
- An author can't approve their own post unless the policy in the action allows it. The API passes the publication's policy in, so the operation records which rule applied.
- `markPublished` is refused unless the post is approved at its current revision.
- The channels of an approved schedule are part of what was approved. Adding one sends the post back to review; changing the time or removing a channel doesn't.
- A published post is locked. An editor can take it off the blog; what platforms already have stays there, and the UI says so.

## Permissions

The API writes as Switchboard, so it checks every call.

| Who | May |
| --- | --- |
| Drive write, no publication yet | Set it up, and become its admin |
| Drive read | Join as author |
| Author | Create ideas and posts, edit, submit and withdraw their own, comment, use AI |
| Editor | Edit any post, review, schedule, publish now, retry, take off the blog, archive |
| Admin | All of that, plus settings, slots, integrations and members |

Members need only read on the drive. Whoever has write on it can change documents directly and is trusted like an admin; the docs say so. With an open policy (local development) people pick a display name, as in Power Chat.

## Slots and the scheduler

- Slots become concrete times in the publication's time zone. A time skipped by the clock change moves to the next valid minute; a repeated one runs once, the first time.
- A post may take a slot before it is approved. The calendar shows it as at risk.
- The API checks every 15 seconds for due posts. It re-reads the post, then publishes only if it is approved at its current revision.
- After downtime a post still goes out up to 2 hours late. After that it is marked missed and needs a new slot. Approving a post after its slot passed never publishes it by surprise.
- "Publish now" is a schedule for this minute, through the same path.

## Never twice

Before a send, the API inserts a row in its own `deliveries` table, unique on post and channel. No row, no send. Then:

| Outcome | What happens |
| --- | --- |
| Accepted | `SENT`, with the link |
| Refused before anything was posted (4xx, rate limit) | `FAILED`; a rate limit is tried again up to 5 times, the rest wait for a person |
| Unclear (timeout, dropped connection, crash while sending) | `UNCLEAR`; never retried by itself. "Check the channel, then mark as posted or send again" |
| Needs a person | `NEEDS_ACTION` |

The table is the API's own, not a processor's, so a replay can't clear it. One channel failing never stops the others.

## Integration modules

Every module is one folder exporting one object. The gallery, connect form, composer, previews, AI limits and publisher all read it, so adding a module changes no other file but the registry.

```ts
interface IntegrationModule {
  id: string;
  name: string;
  category: "social" | "publishing" | "newsletter" | "community" | "automation";
  summary: string;
  connect: { kind: "none" } | { kind: "fields"; fields: ConnectField[] } | { kind: "oauth"; provider: OAuthProvider };
  content: { shape: "short" | "article"; maxLength?: number; count(text: string): number; image: "none" | "optional" | "required" };
  mode: "automatic" | "handoff";
  notes: string[];           // cost, limits and requirements, shown before connecting
  setupUrl?: string;
}
interface IntegrationServer {
  verify(ctx): Promise<{ accountLabel: string; settings?: Json }>;
  publish(ctx, post): Promise<{ url?: string }>;
  refresh?(ctx): Promise<Credentials>;
}
```

The description loads in the browser; the server half never does.

| Module | Connects with | Notes |
| --- | --- | --- |
| Blog | nothing | Built in, on by default |
| X | OAuth | X bills each post, and posts with a link cost far more |
| LinkedIn | OAuth | Personal profile. Company pages need LinkedIn's approval |
| Bluesky | app password | |
| Mastodon | access token | Length limit read from the instance |
| Threads | OAuth (Meta) | Needs a public Switchboard for images |
| Instagram | OAuth (Meta) | Professional account, image required, public Switchboard |
| Facebook Pages | OAuth (Meta) | |
| WordPress | application password | |
| Ghost | Admin API key | |
| Medium | existing token, or hand-off | Medium issues no new tokens |
| Substack | hand-off | No official API for posting |
| DEV | API key | |
| Hashnode | access token | |
| Mailchimp | API key | Sends to an audience; shows its size before approval |
| Buttondown | API key | Same |
| Telegram | bot token and chat | |
| Discord | webhook URL | |
| Slack | webhook URL | |
| Webhook | URL | Signed with HMAC; reaches Zapier, Make and n8n |

Each adapter is written against the platform's current official docs, linked in its folder. If a platform no longer offers what this table says, the module becomes a hand-off and the docs say so.

**Hand-off.** At slot time the post becomes a task: copy the formatted text, open the platform, paste the live link back.

**Developer apps.** X, LinkedIn and Meta need a registered app. An admin pastes its id and secret in settings, or the Switchboard sets them for everyone (`MASTHEAD_X_CLIENT_ID` and so on). The connect screen shows the exact callback address to register. State and PKCE verifier are single use and expire after 10 minutes.

**Credentials** are in an API table, AES-256-GCM, with a key from `MASTHEAD_SECRET_KEY`. Without it Masthead generates one and keeps it in the same database, and tells admins that this protects less **(call: a first connection shouldn't need server access)**. No query returns a credential, and errors are stripped of them.

**Addresses people type** (Webhook, WordPress, Ghost, Mastodon) must be https and must not resolve to a private or local address; redirects aren't followed. `MASTHEAD_ALLOW_PRIVATE_HOSTS=1` lifts this for development.

**Switching a module off** stops new sends and keeps the connection. Scheduled posts that use it are listed first. Disconnecting deletes the credentials.

## Images

One cover per post, uploaded as a Powerhouse attachment: JPEG, PNG, WebP or GIF, up to 8 MB. A public route serves it only once the post is publishing, under an unguessable name. When the Switchboard's address isn't public, modules that need one say so before scheduling.

## Public blog

Public routes under `/api/@froid1911/masthead/blog/<slug>`: the index, a post page, `feed.xml` and `feed.json`. Only published posts of a publication whose blog is on. Markdown is rendered with raw HTML off, with a strict content security policy. Articles sent elsewhere name the blog post as canonical where the platform supports it.

## AI

Server-side through OpenRouter, as Power Chat's summaries do: zero data retention, a timeout, post text passed as data and not as instructions. `OPENROUTER_API_KEY`, `MASTHEAD_AI_MODEL`, or `MASTHEAD_AI_BASE_URL` with its own key for another OpenAI-compatible server. OpenRouter's key is never sent there.

| Action | Gives |
| --- | --- |
| Ideas | Ideas from a theme, the style guide and recent titles; can fill the next free slots |
| Draft | Title, text, excerpt and tags from the brief |
| Rewrite | A selection or the text, by instruction |
| Adapt | One text per chosen channel, within its limit |
| Check | Remarks for author and reviewer, against the style guide |

Results are suggestions with Apply and Discard. Applying one is an ordinary edit, so it also needs approval. Without a key the buttons say what is missing. 40 calls an hour per person.

## UI

It should feel like a newsroom on deadline: fast, dense where it helps, one bold idea. The bold idea is the **run sheet**, a live line of what goes out next with a countdown, visible on every screen.

- **Desk** (home): the run sheet, what needs you now (reviews, changes, hand-offs, failures, missed slots), and gaps in the next 14 days, each with a one-click fix.
- **Board**: columns by status, drag to move where the rules allow it.
- **Calendar**: week and month, slots as places to drop a post, drag to reschedule, empty slots fillable with AI ideas.
- **Composer**: the text on the left, true-to-platform previews on the right that change as you type, a counter per channel, AI in place, autosave. Review and schedule are in the same view.
- **Integrations**: a gallery by category with search, a switch per module, connection state, connect and test in a side panel.
- **Settings**: publication, review rules, slots, members.
- Command palette (Ctrl/Cmd+K), shortcuts, light and dark, usable on a phone, full keyboard access, reduced motion respected. Every empty screen says what to do next.
- The drive badge counts what needs you.

## Limits

One Switchboard process, as in Power Chat: locks and AI limits are in memory. Drafts are readable by everyone who can read the drive, and deleted text stays in a document's history.

## Order of work

1. Documents and pure logic (slots, limits, rendering). 2. API: setup, members, posts, review. 3. Index, scheduler, blog: a post goes online at its slot. 4. Module framework, credentials, address checks. 5. The modules. 6. AI. 7. The app. 8. Docs, branding, a full run in the browser.

## Tests that matter most

- An edited, unapproved or self-approved post never publishes, including through a race between an edit and the scheduler.
- A crash at each point of a send leads to one post or a question, never two posts.
- Every mutation against every role.
- Slots across both clock changes.
- No credential in any query, document, log or error.
- Private addresses refused, including through DNS and redirects.
- The blog escapes hostile Markdown and never shows a draft.
- Every module: request shape, success, refusal, timeout.

Live posting to real accounts isn't part of the automated tests; it needs Frank's accounts.
