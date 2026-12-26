# Masthead: design

Status: written 2026-12-25 for a one-shot build. Frank chose the name, the three core features (AI help, slots, approval), "similar to Power Chat", every integration as a module that is switched on in settings, a UI that is striking and useful, choosing where a post goes when creating it, teasers that link to the main post (such as Instagram and X to Substack), and OpenRouter for text, images and video. Everything else here is the builder's call, marked **(call)** where it could reasonably have gone another way.

## Why

A team that publishes on many channels plans in one tool, writes in another, asks for approval in chat and posts by hand. Masthead puts the plan, the text, the approval and the publishing in one Powerhouse drive, with a record of who approved which words.

## Goals

- Plan and write posts with AI help, for a blog and for social channels, from one post.
- Choose where a post goes when creating it: one main place, and teasers elsewhere that link to it.
- Make its images and videos with AI, at a price shown first.
- Give a post a slot. It goes online at that time without anyone present.
- Nothing goes online unless the required people approved exactly that text.
- Each integration is a module: browse it, switch it on, connect it, test it, switch it off, all in settings.
- Someone new publishes a first post in five minutes, with no integration and no AI key.

## Anti-goals

- Publishing unapproved text, or an approved post that was edited afterwards.
- Posting twice. When it is unclear whether a post went out, a person decides.
- An integration that looks connected and isn't, or a button that can't work and doesn't say why.
- AI that changes a post by itself, or spends money nobody agreed to.
- A teaser that goes out with a missing or dead link.

## Not included

Analytics, reply inboxes, threads and carousels, video editing, comments on a text selection, custom blog domains, editing a post on a platform after it went out.

## Approaches considered

| Approach                                                    | Trade-off                                                                                                                                                                                            |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Masthead decides, the workflow engine sends (chosen)** | The reactor enforces the roles, Masthead's API the approval before anything goes out. Sign-in, secrets, sending and its record come with the engine; the pieces are ours. Needs workflows turned on. |
| B. The browser writes post documents directly               | Less code and works offline, but the reactor accepts backdated actions, so an edit could slip under an approval.                                                                                     |
| C. People build the publishing workflows                    | Flexible, but every publication would have to build one before its first post, and approval would hold only if it was built right.                                                                   |
| D. Masthead sends by itself                                 | No dependency on the engine, but its own credentials, OAuth and 19 adapters to write and maintain. The fallback if the engine can't be started from the background.                                  |

## Shape

A drive is a publication. The drive app **Masthead** opens it. Masthead makes the drive itself, with the publication, and never takes over one that exists: while somebody else's drive was open, anybody could leave something in it.

| Part      | Name                   | Job                                                                            |
| --------- | ---------------------- | ------------------------------------------------------------------------------ |
| Document  | `masthead/publication` | One per drive: settings, members, slots, channels                              |
| Document  | `masthead/post`        | One per post: text, media, reviews, schedule, deliveries                       |
| Subgraph  | `masthead-api`         | All writes, permissions, AI, connections, scheduler, the blog's built-in pages |
| Subgraph  | `masthead-blog`        | Published articles for a site of one's own: public, read-only                  |
| Processor | `post-index`           | Tables for the scheduler and the blog; hands its write client to the API       |
| Drive app | `masthead`             | The UI                                                                         |
| Library   | `integrations/`        | One folder per module, used by the API and the app                             |

The package is `@froid1911/masthead` from the start **(call)**: its name is part of every public URL. The API creates a server-only drive, `masthead-system`, when the Switchboard starts, and `post-index` runs only there, because a processor otherwise runs once per drive over everyone's posts.

## Where it runs

Masthead is a package. It runs in WorkOS, a Powerhouse environment that also runs workflows and other packages, and must not assume that it owns the environment.

- **What comes with the package:** documents, the app, both subgraphs, the processor and the pieces. **What doesn't:** anything in `hosts/` or `powerhouse.config.json`. Those serve only for developing here.
- So the environment needs the permission settings from "Permissions", in its Switchboard and its Connect, workflows turned on, and the variables in the manifest, such as `MASTHEAD_FOUNDERS`. Masthead checks them at start and lists what is missing, in the app too. Nothing is half on.
- The permission flags count for the whole environment. Documents of other packages without a policy stay as open as before.
- It uses the environment's own workflow engine. Its connections and sending workflows live in Masthead's locked drive, apart from the workflows people build.
- It creates what it needs itself, its publications' drives included, touches no drive or document that isn't its own, and names its drives, routes, tables and variables after itself.

## Publication

- `name`, `tagline`, `slug` (unique per Switchboard), `language`, `timezone` (IANA), `styleGuide`.
- `requiredApprovals` (1 to 5, default 1) and `allowSelfApproval` (default off). A publication with one member is offered the switch, so a solo writer isn't stuck.
- `members`: id, name, role. The last admin can't be removed or demoted.
- `slots`: weekday, `HH:MM`, label, and a preset if filling it should set where the post goes. They repeat weekly in the publication's time zone.
- `presets`: a name and a list of destinations (channel, role, delay).
- `channels`: id, module id, name, enabled, account label, connection state (`DISCONNECTED`, `CONNECTED`, `NEEDS_RECONNECT`), non-secret settings. A module may have several channels, such as two Telegram groups.

Credentials are never in a document.

## Post

- Text: `title`, `slug`, `excerpt`, `body` (Markdown), `tags`. `brief` is planning only and never published.
- `media`: images and videos, each an attachment with alt text, size, and `aiGenerated`. One is the cover.
- `destinations`: where it goes, see [Main place and teasers](#main-place-and-teasers).
- `contentRevision` goes up with every change to something that gets published, including media, alt text and destinations.
- `reviews`: reviewer, verdict, comment, the `contentRevision` it was given on, time.
- `schedule`: UTC time, and slot id if it came from one. `missedAt` when a slot passed without approval.
- `deliveries`: channel, status, link, error, attempts, time.
- `comments`, `aiAssisted`, author, timestamps.

```
IDEA -> DRAFT -> IN_REVIEW -> APPROVED -> PUBLISHING -> PUBLISHED
           ^         |            |
           |  CHANGES_REQUESTED   | any edit
           +---------+   IN_REVIEW <+
```

- `PUBLISHING` starts with one operation, `startPublishing`, before the first send. From then on the text is frozen. The post is `PUBLISHED` once every delivery is `SENT` or `SKIPPED`.
- If a channel refuses its text, an editor can change that one destination. The change needs approval by the same rules, and touches nothing else.
- `ARCHIVED` is reachable from every state except `PUBLISHING`, and restores to `DRAFT`, or to `PUBLISHED` if the post was online.

Rules in the reducers:

- An approval is given on one `contentRevision`, once per reviewer, and carries a hash of everything that would be published. For any other text it is refused. Editing an approved post sends it back to review, and the new words need approval.
- Requesting changes needs a comment.
- Nobody's approval counts for their own words. The post keeps, for everyone who changed it, which other people have approved their words since. It is approved when everyone's words have `requiredApprovals` approvals from others who may still review. So two people who both changed a post can approve each other's words. Asking for changes takes back one's earlier approvals. With self-approval allowed, approvals are simply counted. The API passes the publication's rules in, so the operation records which applied.
- `startPublishing` is refused unless the post is approved at its current revision, and approved before its slot.
- Where an approved post goes is part of what was approved. Adding a destination or changing its text sends the post back to review; changing the time or removing a destination doesn't, and doesn't raise the revision. The main place can't be removed while others point to it.
- An editor can take a post off the blog. Teasers still waiting for it are cancelled; what platforms already have stays there, and the UI says so.

## Main place and teasers

Creating a post starts with "Where does it go?".

- Each destination is a channel with a role: `MAIN` (the full post), `TEASER` (short, points to the main post) `COPY` (the full post again, naming the main one as canonical where the platform can) or `POST` (stands on its own, such as a plain social post). There is at most one `MAIN`, and teasers and copies need one.
- Teasers wait for the main post's link. So do copies on platforms that take a canonical address; other copies go at once.
- A module says whether it returns a link: always, sometimes or never. With "never" (Slack) it can't be the main place of a post that has teasers. With "sometimes" (Webhook, a private Telegram chat) a person is asked for the link, as with a hand-off.
- A destination has its own text, its own media choice (such as a 4:5 crop for Instagram) and, for a teaser, a delay after the main post.
- **Presets** are saved combinations, such as "Substack, teasers on X and Instagram". A slot can carry one, so filling it also sets where the post goes.
- AI writes the teasers from the main text, one per platform, each with its own hook and not the same text cut shorter.

A teaser contains `{link}`. The composer shows where it lands and counts it at the platform's length.

- Teasers wait (`WAITING`) until the main post is `SENT` with a link, then go after their delay. If the main post fails, they don't go.
- With a hand-off main place such as Substack, the link is the one a person pastes. It must be https, on the address set for that channel, and answer without an error. The teasers then go without further approval, because their text was approved and only the link is filled in.
- After 24 hours without a link, a person is asked. Nothing goes late by surprise.
- Instagram captions have no clickable links. Its teaser says "link in bio" instead of `{link}`, and the task list shows the link to put there.

## Permissions

Frank's decision: the reactor's document permission system enforces the roles. Each document carries its policy, and the reactor refuses a write that the policy doesn't allow, wherever it comes from.

| Who     | May                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------- |
| Founder | Create a publication, and become its admin                                                                          |
| Author  | Edit, submit and withdraw their own posts, comment, remove their own comments, use AI for text and images           |
| Editor  | Edit any post, review, archive, remove any comment, schedule, publish now, retry, take off the blog, generate video |
| Admin   | All of that, plus settings, slots, integrations and members                                                         |

- **Groups.** Each publication has three reactor groups, admins, editors and authors, in its own protected drive. Policies name only groups, never people.
- **Founders.** A publication spends the AI budget of the Switchboard's key, so whoever runs the Switchboard decides who may create one: its `ADMINS`, and the addresses in `MASTHEAD_FOUNDERS`, or everybody signed in with `*`.
- **The drive is Masthead's own.** It is made with the publication, closed before it exists, and carries a policy like every other document: the Switchboard changes it, members read it, and that's all. The Switchboard's key is its creator and its owner. So nobody can share, rename or delete it in Connect, its founder included, and nor can a workflow, which asks only the reactor.
- **All or nothing.** The app sends something random with the call. Sent again after a crash or a second click, it finishes the same publication or returns it. Its founder gets in only with the last step, so nobody ever works in half of one.
- **One place each.** A publication's drive hangs under nothing, and the publication, its groups and its posts hang under that drive only. Each names its drive in its signed first state. Whatever doesn't match isn't used.
- **Nobody inherits a way in.** For every operation of the Switchboard's on these documents, the tables name its key. So a right to write to the drive, which only an admin of the Switchboard could still give, is no right to change who is in.
- **People sign for themselves** what is theirs to say: editing, submitting, reviewing, commenting, archiving. A condition binds the name in the action to the signer, and authors to their own posts. So an approval carries the signature of the person who gave it.
- **The Switchboard signs** what needs an overview: creating posts, slots, schedule, publishing, members, channels. Its grant leaves out everything people sign, because it signs whatever reaches it unsigned.
- Anything not listed is refused for everyone, undo and redo included.

**What the reactor can't judge.** It judges an action by the date its sender wrote on it, so an edit could be slipped in under an older approval. It does so again whenever something changes, and in every other reactor, by the roles of that date. Five things close that, tested on 6.3.9:

1. **One door.** The app sends signed actions through a Masthead mutation. It accepts only the caller's own signature, a current date, and the publication's real rules, and passes the action on unchanged. The Switchboard's permission tables keep every other door shut.
2. **An approval names its text.** It carries a hash of everything that would be published, and the reducer refuses it for any other text.
3. **Actions and changes of roles never change places.** What somebody signs has to be dated after the last change of any role, at most a tenth of a second ahead of the server's clock. A change of a role is dated after everything that was let in. So what was accepted stays accepted.
4. **The policy is part of a document's creation.** One added afterwards could be undercut by an action dated before it.
5. **The history is checked before publishing,** also for anything that counted once and doesn't any more, and what goes out is a sealed copy in the API's own table. The blog, retries and later teasers use that copy, so a changed history can't change what is online.

**What Masthead can't close itself.** On 6.3.9 the workflow engine runs on every signed-in person's behalf without asking what they may read. A workflow with the trigger `document-event` gets every change to every document, and a connection can be used by whoever knows its id. Both were shown on a local Switchboard.

- **Sending without approval is closed here:** Masthead seals every delivery, and its pieces refuse one without a valid seal. Nobody else can read a connection's secrets.
- **Reading along isn't:** whoever can create workflows on the Switchboard can read drafts, comments and settings. Until Powerhouse changes that, Masthead belongs only on a Switchboard where everybody who can create workflows may read them. The installation guide and the settings say so.

**Needs:** Renown sign-in everywhere, also in development, so there are no guests. On the Switchboard `AUTH_ENABLED`, `DOCUMENT_PERMISSIONS_ENABLED` and the four `REACTOR_` flags for decisions, enforcement, groups and conditions, and a signed-in Switchboard (`ph login`). The same four flags in every Connect that syncs with it. On 6.3.9 such a Connect also has to keep its reactor on the main thread (`in-process`) or have none (`remote`): Powerhouse leaves the model of groups out of the shared worker, and without the groups Connect shows nothing of a publication. Credentials have to be checked, too: with `SKIP_CREDENTIAL_VERIFICATION` anybody could sign in as anybody. Masthead tests this at start, with one hidden document, and refuses to run without it, saying what is missing.

## Slots and the scheduler

- Slots become concrete times in the publication's time zone. A time skipped by the clock change moves to the next valid minute; a repeated one runs once, the first time.
- The time of a slot holds one post, also if somebody schedules another one without naming the slot. Posts that all name none can share a time.
- A post may take a slot before it is approved. The calendar shows it as at risk.
- The API checks every 15 seconds for due posts. It re-reads the post and the publication, checks the post's history, and that the approvals still satisfy today's rules and that every approver may still review, and only then starts publishing. If the rules got stricter, the post goes back to review and its editors see why.
- After downtime a post still goes out up to 2 hours late. After that it is marked missed and needs a new slot. Approval must come before the slot: a post approved after it is missed, too.
- "Publish now" is a schedule for this minute, through the same path.

## Never twice

`startPublishing` is the lock: the reducer accepts it once, so an edit that arrives later is refused, and one that arrives earlier stops the publishing.

Before a send, the API inserts a row in its own `deliveries` table, unique on post and channel. No row, no send. Then:

| Outcome                                                         | What happens                                                                               |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Accepted                                                        | `SENT`, with the link                                                                      |
| Refused, and the module is sure nothing was posted              | `FAILED`; a rate limit is tried again up to 5 times, the rest wait for a person            |
| Unclear (timeout, dropped connection, 5xx, crash while sending) | `UNCLEAR`; never retried by itself. "Check the channel, then mark as posted or send again" |
| Needs a person                                                  | `NEEDS_ACTION`                                                                             |
| Teaser without its link yet                                     | `WAITING`                                                                                  |

The table is the API's own, not a processor's, so a replay can't clear it. One channel failing never stops the others, except those waiting for its link. A module that posts in several steps says "nothing was posted" only up to its last step.

## Integration modules

Every module is one folder exporting one object. The gallery, connect form, composer, previews, AI limits and publisher all read it, so adding a module changes no other file but the registry.

```ts
interface IntegrationModule {
  id: string;
  name: string;
  category: "social" | "publishing" | "newsletter" | "community" | "automation";
  summary: string;
  content: {
    shape: "short" | "article"; // a social text, or the whole post
    roles: ("MAIN" | "TEASER" | "COPY" | "POST")[];
    maxLength?: number;
    count(text: string): number;
    links: "clickable" | "plain";
    returnsLink: "always" | "sometimes" | "never";
    canonical: boolean;
    image: MediaRule; // none, optional or required; types, sizes, aspect ratios
    video: MediaRule; // the same, with durations
  };
  delivery:
    | { kind: "blog" }
    | { kind: "handoff"; openUrl: string; steps: string[] }
    | {
        kind: "piece";
        pieceName: string;
        pieceVersion: string;
        actionName: string;
      };
  notes: string[]; // cost, limits and requirements, shown before connecting
  setupUrl?: string;
}
```

**Masthead decides, the engine sends.** Connecting a channel creates two documents in the `masthead-system` drive: a `powerhouse/connection`, and a `powerhouse/workflow` with a manual trigger and one step, the piece's action. Once a post is frozen and its delivery claimed, Masthead starts that workflow in process and reads the link from the run. A test on 6.3.9 showed that this works from a timer with permissions enforced, and that a started step is never repeated after a crash.

- **Masthead locks the drive.** A drive made by a mutation is open to everyone, and read access is enough to start a workflow. So Masthead protects it before anything is in it, and grants write only to a fixed address nobody holds a key for, as which it calls the engine. Whoever administers the Switchboard can still open it and is trusted.
- **One attempt.** The step itself sets `maxAttempts: 1`; the workflow's policy doesn't count. A piece that retries internally isn't used.
- **The exact version.** The engine quietly runs another version if the pinned one is missing, so Masthead checks before every send and doesn't send otherwise. Our own pieces carry the package's version, so their pins move after each release.
- **After a crash or a deploy** Masthead looks the run up by its delivery id. No run means nothing was sent. A run that waits still goes out by itself.
- **Failures are unclear unless proven otherwise.** The engine reports a timeout, a crash and a refusal alike. Masthead calls a send refused only if the engine never reached the piece, our own piece says so by name, or the module's mapping recognizes the platform's refusal beyond doubt.
- Post content goes into the payload, never into a step's settings, which the engine evaluates.
- **Every piece is our own**, in this package's `pieces/` **(call)**. An audit of 13 ready-made ones found that 7 can't do what we need: no live link, no canonical address, two steps to send, or, in Slack's case, possibly two posts. Four more lack alt text, an image in the same step, or a refusal one can tell from a network failure. With 12 to write anyway, the rest follow the same pattern: send once, return the live link, carry alt text, name the reason of a refusal, and need no download at run time. Other workflows can use them too.

The description loads in the browser; the piece never does. Every piece takes the same input and returns the post's id and live address, so adding a platform means one piece and one description. What a channel gets is worked out in one place, `lib/compose.ts`, for the preview, the checks before review and the publisher, so people approve exactly what goes out. Nothing is shortened silently.

| Module         | Connects with                       | Notes                                                    |
| -------------- | ----------------------------------- | -------------------------------------------------------- |
| Blog           | nothing                             | Built in, on by default                                  |
| X              | OAuth, with one's own developer app | X bills each post, and posts with a link cost far more   |
| LinkedIn       | OAuth                               | Personal profile. Company pages need LinkedIn's approval |
| Bluesky        | app password                        |                                                          |
| Mastodon       | access token                        | Length limit read from the instance                      |
| Threads        | OAuth (Meta)                        | Needs a public Switchboard for images                    |
| Instagram      | OAuth (Meta)                        | Professional account, image required, public Switchboard |
| Facebook Pages | OAuth (Meta)                        |                                                          |
| WordPress      | application password                |                                                          |
| Ghost          | Admin API key                       |                                                          |
| Medium         | existing token, or hand-off         | Medium issues no new tokens and doesn't support the API  |
| Substack       | hand-off                            | No official API for posting                              |
| DEV            | API key                             |                                                          |
| Hashnode       | access token                        | Its API needs a paid plan on the publication             |
| Mailchimp      | API key                             | Sends to an audience; shows its size before approval     |
| Buttondown     | API key                             | Same                                                     |
| Telegram       | bot token and chat                  |                                                          |
| Discord        | webhook URL                         |                                                          |
| Slack          | webhook URL                         |                                                          |
| Webhook        | URL                                 | Signed with HMAC; reaches Zapier, Make and n8n           |

Each piece is written against the platform's current official docs, linked in its folder, and the connect form comes from the piece. If a platform no longer offers what this table says, the module becomes a hand-off and the docs say so.

**Hand-off.** At slot time the post becomes a task: copy the formatted text, open the platform, paste the live link back.

**Developer apps.** X, LinkedIn and Meta sign-in needs a registered app. An admin pastes them in settings, or the Switchboard sets them for everyone (`MASTHEAD_LINKEDIN_CLIENT_ID` and so on). The connect screen shows the exact callback address to register, which the engine gives.

**Credentials** are the engine's secrets: encrypted, outside every document, never returned by a query. In production the engine needs `PH_WORKFLOWS_SECRETS_MASTER_KEY`. Errors are stripped of credentials before Masthead stores or shows them.

**Addresses people type** (Webhook, WordPress, Ghost, Mastodon) are reached from the engine's worker, which refuses private and local addresses. `PH_WORKFLOWS_EGRESS_ALLOW_ADDRESSES` widens that for development. Masthead checks a pasted link the same way.

**Switching a module off** stops new sends and keeps the connection. Scheduled posts that use it are listed first. Disconnecting deletes the credentials.

## Media

Images (JPEG, PNG, WebP, GIF, up to 8 MB) and videos (MP4, up to 100 MB) are Powerhouse attachments, uploaded or made with AI. A public route serves a file only once its post is publishing, under an unguessable name. When the Switchboard's address isn't public, modules that need one say so before scheduling. Each module states what it accepts, and the composer checks against that before review, not at slot time.

## Public blog

Public routes under `/api/@froid1911/masthead/blog/<slug>`: the index, a post page, `feed.xml` and `feed.json`. It shows only posts that have the Blog as a destination, once it is `SENT`, and nothing when the Blog module is off. Markdown is rendered with raw HTML off, with a strict content security policy. The canonical address is always the main place's, on the blog's own pages too when the blog has a copy.

### The blog as an API

Frank's idea: a site of one's own, such as a Next.js app built later, fetches the articles through a subgraph.

- **`masthead-blog`** is a subgraph of its own, public and read-only, apart from `masthead-api`, so nothing private is even in reach. It reads only the sealed copies.
- It offers the publication (name, tagline, language), the articles a page at a time, by tag and by slug, and the tags. An article has title, slug, excerpt, the text as safe HTML and as Markdown, cover with alt text and size, tags, the author's name, when it went out and was last changed, and its canonical address. No ids of people, no drafts, no schedule.
- **The site's address.** An admin sets where articles live, such as `https://blog.example.com/{slug}`. From then on that is the article's link: teasers, copies, feeds and the canonical address use it, and the built-in pages point to it. Without one, the built-in pages stay the blog.
- **When an article goes out or is taken down,** Masthead calls an address on the site, signed like the Webhook module, so the site can refresh that page at once. Before teasers go out, Masthead checks that the article answers at its address. If it doesn't within 10 minutes, a person is asked.
- Images come from Masthead's public media address with a fixed name each, so a site can cache them for good.

The Next.js app itself is a later project. Until then the API is the promise: fields are added, not changed.

## AI

Everything goes through OpenRouter with one key, on the server: `OPENROUTER_API_KEY`. A publication can use its own key instead, stored encrypted. Admins pick the model for text, images and video in settings from OpenRouter's current lists, leaving out models that can't keep to the privacy rule below or whose price can't be worked out, with defaults from `MASTHEAD_AI_MODEL`, `MASTHEAD_IMAGE_MODEL` and `MASTHEAD_VIDEO_MODEL`.

| Action  | Gives                                                                                                             |
| ------- | ----------------------------------------------------------------------------------------------------------------- |
| Ideas   | Ideas from a theme, the style guide and recent titles; can fill the next free slots                               |
| Draft   | Title, text, excerpt and tags from the brief                                                                      |
| Rewrite | A selection or the text, by instruction                                                                           |
| Teasers | One text per chosen channel, within its limit                                                                     |
| Check   | Remarks for author and reviewer, against the style guide                                                          |
| Image   | 1 to 4 images from a prompt drafted from the post, in the shape a channel needs; can start from an existing image |
| Video   | One clip from a prompt, or from the post's image as first frame                                                   |

- **Suggestions only.** Results come with Apply and Discard. Applying one is an ordinary edit, so it also needs approval. Post text is passed as data and not as instructions.
- **Images** use `POST /api/v1/images`. **Videos** use `POST /api/v1/videos`, a background job that is polled; it survives a restart, and the person can leave and come back. Finished files are fetched at once, because OpenRouter promises no fixed retention.
- **Money.** Before an image or video, the UI shows what it usually costs and the highest price it can come to. A video always asks. That amount is reserved before the call and replaced by `usage.cost` after it; text counts too. Two limits apply, and at either nothing more starts: each publication's monthly budget, $20 unless an admin changes it, and one for everything on the Switchboard's key, `MASTHEAD_AI_MONTHLY_USD`, $50 by default, which only whoever runs the Switchboard can change **(call)**. A publication with its own key has only its own budget.
- **Privacy.** Text and images go only to providers on OpenRouter's zero-retention list. Even there, some models' providers may keep any request for a while to look for abuse; the default models aren't among them, and the UI says it for each model. For video there is no such promise. The UI says both where it matters.
- **Labels.** Media made with AI is marked as such in the post, and on platforms whose API has a field for it.
- Without a key the buttons say what is missing. 40 text calls an hour per person.

## UI

It should feel like a newsroom on deadline: fast, dense where it helps, one bold idea. The bold idea is the **run sheet**, a live line of what goes out next with a countdown, visible on every screen.

- **Desk** (home): the run sheet, what needs you now (reviews, changes, hand-offs, failures, missed slots), and gaps in the next 14 days, each with a one-click fix.
- **Board**: columns by status, drag to move where the rules allow it.
- **Calendar**: week and month, slots as places to drop a post, drag to reschedule, empty slots fillable with AI ideas.
- **New post**: where it goes comes first, as presets and a picker of connected channels, main place on top and teasers below, linked by a line. Then blank, brief or AI draft.
- **Composer**: one tab per destination, the text on the left, true-to-platform previews on the right that change as you type, a counter per channel, AI in place, autosave. Review and schedule are in the same view.
- **Integrations**: a gallery by category with search, a switch per module, connection state, connect and test in a side panel.
- **Settings**: publication, review rules, slots, members.
- Command palette (Ctrl/Cmd+K), shortcuts, light and dark, usable on a phone, full keyboard access, reduced motion respected. Every empty screen says what to do next.
- The drive badge counts what needs you.

## Limits

How much a post and one call can hold is in `lib/limits.ts`, for the API and the app, so that nobody can slow down everybody else.

One Switchboard process, as in Power Chat: locks and AI limits are in memory, so two processes on one database aren't supported. Nobody can delete a publication yet but an admin of the Switchboard. Everyone who reaches a document sees its name and its policy, so names say nothing. Without the engine, posts go only to the blog and to hand-offs, and the Integrations screen says why. Drafts are readable by every member, and deleted text stays in a document's history. What someone's Connect has synced stays there after they leave.

## Order of work

1. Documents and pure logic (slots, limits, rendering). 2. API: setup, members, posts, review. 3. Index, scheduler, blog: a post goes online at its slot. 4. Module framework, credentials, address checks. 5. The modules. 6. AI: text, images, video. 7. The app. 8. Docs, branding, a full run in the browser.

## Tests that matter most

- An edited, unapproved or self-approved post never publishes: not through a race between an edit and the scheduler, an editor approving their own rewrite, an approval after the slot, or rules that got stricter.
- A crash at each point of a send leads to one post or a question, never two posts.
- Every mutation against every role.
- Slots across both clock changes.
- No credential in any query, document, log or error.
- Private addresses refused, including through DNS and redirects.
- The blog escapes hostile Markdown and never shows a draft.
- Teasers: never before the main link exists, never with `{link}` left in, never after a failed main post.
- The AI budget holds when several generations start at once.
- Every module: request shape, success, refusal, timeout.

Live posting to real accounts isn't part of the automated tests; it needs Frank's accounts.
