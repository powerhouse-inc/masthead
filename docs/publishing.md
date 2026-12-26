# Publishing: how an approved post goes out

Masthead looks at every due post, seals what was approved, starts the publishing
and sends each place once. The code is in `subgraphs/masthead-api/publishing/`.
This page is what its tests and its review go by.

**Four sentences that always hold**

1. Nothing goes out that wasn't approved exactly like that, and nothing is sent,
   retried or linked from anything but its sealed copy.
2. Nothing goes out twice without a person's word. "Not sent" and "failed" are
   claims, said only when they are certain.
3. Nothing gets stuck in silence: whatever can't go on is told to somebody who can
   do something about it, with what to do.
4. One post's or one channel's trouble holds up no other.

## Who holds what

| Where                    | What it says                                                          |
| ------------------------ | --------------------------------------------------------------------- |
| The post's document      | What people see and decide: the status of each delivery               |
| `deliveries` (own table) | What happened to the send: one row for each post and channel          |
| `sealed` (own table)     | What goes out, word by word. Never changed, only followed by the next |
| `media` (own table)      | The files of sealed copies, under names that nobody can guess         |
| `held` (own table)       | Posts that aren't sent, and why, for admins                           |
| The engine's journal     | What became of a send that nobody waited for                          |
| `masthead_blog` (own)    | Where readers find what is out: see [The blog](#the-blog)             |

The two orders that everything else rests on:

- **Before a send:** claim the row, write `SENDING` into the post, note "handed
  over" in the row, then call the engine. So whatever isn't noted as handed over
  certainly wasn't sent.
- **After a send:** write the result into the row, then into the post. So a result
  that is known is never lost, and never asked for twice.

## One look at a post

`look(postId)` does the next thing for one post, and can be repeated at any time.
It takes the publication's lock and then the post's, and never holds them while
it waits for a network. The first line that doesn't hold ends it.

| #   | Has to hold                                               | Otherwise                                                                    |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Post and publication are ours, and the drive is closed    | Held, for admins. Tried again, since it can be put right                     |
| 2   | Approved                                                  | `markMissed` (`NOT_APPROVED`) once its slot has passed                       |
|     | Its time has come                                         | Nothing                                                                      |
|     | At most 2 hours late (`GRACE` in `lib/deliveries.ts`)     | `markMissed` (`TOO_LATE`)                                                    |
|     | Approved before its slot                                  | `markMissed` (`NOT_APPROVED`)                                                |
| 3   | `checkHistory`                                            | Held, for admins. Not tried again until somebody gives the post another time |
| 4   | The approvals are enough under today's rules and members  | `returnToReview` with the reason, and then missed                            |
| 5   | No problem that stops it, and its address is free         | `returnToReview` with the reason, and then missed                            |
| 6   | Seal every place, `startPublishing`, a row for each place | The next look finishes it                                                    |

Before line 3, a swap of times that a crash has cut in half is finished
(`swaps.ts`). If that isn't certain, both posts are held until a person has given
them a time.

A channel that is off, disconnected or gone stops only its own place, which
starts as `FAILED`.

What a crash leaves between the steps of line 6:

- **sealed, not started:** nothing is out. The next look seals again, over it.
- **started, no rows:** the next look adds a row for each delivery without one.

`checkHistory` sees only what this reactor has judged again so far. The door is
the first barrier (`accepted.ts`), and this is the second one, not the only one.

## Sealed copies

`copies.ts` makes a copy from the approved post in line 6, and nothing that goes
out is made from anything else: no send, no try after that, no teaser, no article
on the blog. `{link}` and the addresses of files are the only things filled in
later, and a copy with a `{link}` left in it never goes.

- **Files** are had right after the start, outside the locks, for all places at
  once, also for teasers that go out in three days. An upload has to be of the
  type and size that the post says. An image from another server is copied, at
  most 8 MB, and is what its bytes say. If one can't be had, its place is
  `FAILED` and says which. "Send it again" tries once more to get it.
- A copy gets the next number when its files are in it, and when a **changed text**
  was approved. The old ones stay. Before a changed text is sealed, the history
  and the approval are checked again.
- A post that says something else than its copy, without a change that people
  reviewed, changes nothing: the copy goes out.
- If the copy is lost, nothing is sent, and the text says what to do.

## The states of a delivery

The row's state, and what is certain with it:

| Row       | Means                                                                                 |
| --------- | ------------------------------------------------------------------------------------- |
| `ready`   | Nothing is under way under this delivery id. With `unsure`, an earlier try may be out |
| `claimed` | About to be handed over. This try certainly wasn't sent                               |
| `handed`  | The engine may have it. Only the engine knows                                         |
| `known`   | The result is in the row                                                              |

`unsure` is set by an `unclear` result and stays with the delivery id. A person's
word is what lets such a delivery go again, with the same id and `repeat`.

### Every way from one state to the next

"Post" is the status in the document. A dash means that it doesn't change. While
a row is `unsure`, every `FAILED` in this table is `UNCLEAR`.

| From (post, row)                      | What happens                                              | Post                          | Row                                        |
| ------------------------------------- | --------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| none                                  | Publishing starts                                         | `QUEUED`, `WAITING`           | `ready`, new id                            |
| none                                  | It starts, and this place can't go                        | `FAILED`                      | `ready`, new id                            |
| `QUEUED`/`WAITING`, `ready`           | Released, by a person's hand                              | `NEEDS_ACTION`                | -                                          |
| `QUEUED`/`WAITING`, `ready`           | Released, but the channel is off, gone or disconnected    | `FAILED`                      | -                                          |
| `QUEUED`/`WAITING`, `ready`           | Released, but the engine is off: waits up to 2 hours      | `QUEUED` with the reason      | - (later `FAILED`)                         |
| `QUEUED`/`WAITING`, `ready`           | Released: claimed                                         | `SENDING`                     | `claimed`                                  |
| `QUEUED`/`WAITING`, any               | The article was taken off the blog, and this points to it | `SKIPPED`                     | -                                          |
| `QUEUED`/`WAITING`, `ready`           | A file of its copy can't be had                           | `FAILED`, which one and why   | -                                          |
| `QUEUED`/`WAITING`, `known`: sent     | Only an older copy of the post says so, such as a backup  | what the result means         | -                                          |
| `SENDING`, `claimed`                  | The channel is still on, and the account the same: handed | -                             | `handed`                                   |
| `SENDING`, `claimed`                  | The channel went off meanwhile                            | `FAILED`; `unsure`: `UNCLEAR` | `known`                                    |
| any, `claimed` by a past process      | A crash before the hand-over                              | -                             | `ready`, same id                           |
| `SENDING`, `ready`                    | The same, one step later                                  | as if `QUEUED`                | as if `QUEUED`                             |
| `SENDING`, `handed`                   | The engine answers                                        | -                             | `known`                                    |
| `SENDING`, `handed` by a past process | The engine is asked for the outcome                       | -                             | `known`, or `handed` while it says running |
| `SENDING`, `handed`                   | For an hour, nobody can say                               | -                             | `known`: unclear                           |
| `SENDING`, `handed`                   | For more than an hour, this process waits for the engine  | `SENDING`, and says so        | -                                          |
| `SENDING`, no row                     | The tables were lost                                      | `UNCLEAR`                     | `known`: unclear                           |

A result that is `known` is written into the post (`meaningOf` in `results.ts`):

| Result                                  | Post                                                     | Row                                       |
| --------------------------------------- | -------------------------------------------------------- | ----------------------------------------- |
| sent, with a link                       | `SENT`                                                   | -                                         |
| sent without a link, others wait for it | `NEEDS_ACTION`: paste the link                           | -                                         |
| sent without a link otherwise           | `SENT`                                                   | -                                         |
| refused, try again later                | `QUEUED` with the reason, 5 times at most, then `FAILED` | `ready`, **new id**, not before that time |
| refused, sign in again                  | `FAILED`, and the channel needs a new sign-in            | -                                         |
| refused                                 | `FAILED`                                                 | -                                         |
| not sent                                | `QUEUED` with the reason, 4 times at most, then `FAILED` | `ready`, **same id**, without `repeat`    |
| unclear                                 | `UNCLEAR`, and where to look                             | `unsure`                                  |
| refused or not sent, while `unsure`     | `UNCLEAR`: it proves nothing of the earlier try          | -                                         |

What people do. Each needs the locks, an editor, and a delivery that is as they
have seen it:

| From                                | Who does what                         | Post             | Row                                                    |
| ----------------------------------- | ------------------------------------- | ---------------- | ------------------------------------------------------ |
| `FAILED`                            | Send it again                         | `QUEUED`         | `ready`: a new id after "refused", else the same       |
| `UNCLEAR`                           | Looked, it isn't there: send it again | `QUEUED`         | `ready`, same id, `unsure`: goes with `repeat`         |
| `UNCLEAR`, `NEEDS_ACTION`, `FAILED` | It is there                           | `SENT`           | `known`: sent                                          |
| all but `SENDING`, `SENT`           | Leave it out                          | `SKIPPED`        | - (the blog: `off_at`)                                 |
| `FAILED`                            | Change its text (through the door)    | `NEEDS_APPROVAL` | -                                                      |
| `NEEDS_APPROVAL`                    | Approve the change (through the door) | `QUEUED`         | `ready`, new id; its new text is sealed before it goes |
| the blog's `SENT`                   | Take it off the blog                  | -                | `off_at`; what waits for it is `SKIPPED`               |

Refused, with a reason: sending again what is `SENDING` or known to be out; a
teaser whose article was taken down (only "leave it out" is left); a repeat after
the channel moved to another account; leaving out a place that is out already.

`SENT` and `SKIPPED` are the end. A post whose places are all left out is a draft
again; if it is published anew, that is another round with new rows' contents and
new ids.

## The timer

`scheduler.ts` asks every 15 seconds, and only brings posts to `look`:

1. posts whose row isn't `noted`: something of them isn't in the post yet. They
   come first and need no index;
2. `duePosts` of the index, page by page;
3. `passedPosts`: a slot has passed without an approval.

- Each publication has a lane of its own with 3 looks at a time, because the looks
  of one wait for the same lock. A look that takes longer than 150 seconds isn't
  waited for, and one that finds its publication locked empties the lane.
- A look says when the next one makes sense. Until then the post is left alone,
  unless it has changed, and for 10 minutes at most.
- After a failure the waits grow from 15 seconds to 10 minutes.
- `wake(postId)` looks at once, for whoever has just changed something. It must
  not be called while holding a lock, and nobody waits for it.

What may keep posts from going out is said once in the log and in
`mastheadFeatures.publishingTroubles`: an index that hasn't swept for half an
hour, an engine that is off, a clock that has jumped, posts that can't be looked
at, a database that doesn't answer.

With `MASTHEAD_PUBLISHING=off` the timer isn't started, `wake` does nothing, and
"publish now", "send it again" and "take it off the blog" are refused with
`PUBLISHING_OFF`. No row changes. See `docs/operations.md` for what it is for.

## Who is told what

| Who                | Where                                                                    | What                                        |
| ------------------ | ------------------------------------------------------------------------ | ------------------------------------------- |
| Editors and admins | The delivery's status and `error`, and `mastheadDeliveries` for the rest | Everything that needs a decision            |
| Editors            | `missedReason`, `returnReason`                                           | Why a post didn't go out at its slot        |
| Admins             | `mastheadHeld`, and `held` in `mastheadDeliveries`                       | Posts whose history or place isn't sound    |
| Everybody          | `mastheadFeatures.publishing` and `publishingTroubles`                   | What whoever runs the Switchboard has to do |

## The blog

The code is in `subgraphs/masthead-api/blog/`. Nothing is sent anywhere. The
publisher asks the blog's place, `place.ts`, whether the article answers at its
address, as often as it takes and after every restart. It answers like a channel:

- "sent" with the article's address, from `articleUrl`;
- "running" while it doesn't show yet, for 10 minutes at most;
- "unclear" after that. The article is out then, and a person decides;
- "refused" if the blog is off, or the article was taken off it.

Each step has a time limit. If the database fails or hangs, the publisher asks
again, and after 10 minutes a person is told.

**What readers see** is decided in one place, `isOut` in `shelf.ts`, and only from
the ledger. An article is out if all of this holds:

- its row of the channel `blog` has no `off_at`. That is written before the
  document says so, so an article is gone at once, also if a crash comes between;
- the row is `handed`, or `known` as "sent" or "unclear", or `unsure`;
- the place has noted this sealed copy in the table `articles`.

So a site of one's own can ask for an article before it counts as sent, and an
article that is sent once more never disappears meanwhile, and keeps its date.

| Table (`masthead_blog`) | What it says                                                            |
| ----------------------- | ----------------------------------------------------------------------- |
| `articles`              | Which sealed copy is a post's article, and when it first went out       |
| `files`                 | The names under which readers get an article's files                    |
| `names`                 | The addresses that blogs had before                                     |
| `sites`                 | The address of a site of one's own, what to call there, and the secret  |
| `calls`                 | The calls to it, for 30 days. `articles.told` is what it has heard last |

**The publication** is shown as it was sealed with the newest article: its name,
tagline, language and time zone. Its document only says where the blog is and
whether it is on. Before the first article is out, there is no blog.

**Old addresses** (`names.ts`) go on leading to the blog that had them. Another
publication gets one only if its admin insists, and a new one never by itself. Its
own first article then ends the old links.

**What readers may cost.** Everything public, that is pages, files and the public
subgraph, goes through one gate (`lib/blog/gate.ts`). 4 requests work at once, 200
wait for up to 3 seconds, and whoever comes then gets 503 with `Retry-After`. While
a call of somebody who is signed in runs, readers go one at a time, with a breath
between them. So those who write and publish don't wait behind a crowd. Where a blog is and whether
it is on are in memory (`directory.ts`), and the list of what was ever out
(`shelf.ts`). Whether an article is out is asked of the ledger each time.

At most 200 files go out at once. One that stands still for a minute ends, and for
5 seconds only if somebody else needs the place. Pictures from the database are in
memory once for all who read them, 64 MB together at most.

**Old and new pages:** a page may be kept for a minute (`max-age=60`) by whatever
stands between the Switchboard and its readers. The Switchboard itself never
answers with an article that was taken down.

### Files

`GET media/<name>` serves them, whole or in parts. An uploaded file goes through
piece by piece, however large it is. An image that was copied from another server
has 8 MB at most and comes from the database. Each file has two kinds of names, and neither leads to the other:

- **Channels** get the name in the ledger. It works while a channel has the post
  in hand, and for good once the post is out there or may be: what is on a platform
  or in a mailbox may show it from here. It doesn't work for a post that was
  refused. Whoever publishes by hand can load it from when it is their turn.
- **Readers of the blog** get another one, made from it with a hash
  (`nameForReaders`). It works exactly as long as the article is out.

So taking an article down ends its pictures, and no other post or channel loses
one. A browser keeps a picture of the blog for a day, and a cache that serves many
for a minute (`s-maxage=60`), before it asks again and gets 304 or 404. What goes to
a channel stays, so its address can be kept for good.

### A site of one's own

`mastheadSetSite` sets it. From then on `articleUrl` gives the site's addresses.

- **Calls** (`calls.ts`) go out when an article is published, changed or removed,
  and when the blog itself changes. Three tries, after 10 seconds and a minute,
  and nobody waits for them. A site that hasn't taken "removed" is called every
  hour for a day. Each site gets one call at a time and holds up no other. What there is to say is worked out from what the site
  heard last, so after a crash the next start says it.
- **The look:** once the site was called, the place loads the article's address
  there every 15 seconds. Teasers wait for that, and nothing else does: readers of
  the built-in pages and of the API have the article already.
- **After 10 minutes** the delivery is `UNCLEAR`. A person sends it again, says
  that it is there (for sites that let only browsers in), or leaves it out, which
  takes it down. If an admin takes the site's address away, "send it again" uses
  the built-in page.

## The tests

- `random-run.test.ts` plays many posts, results, people and crashes at random and
  checks the four sentences. `MASTHEAD_ROUNDS` and `MASTHEAD_SEED` make it longer
  or another one. If it fails, it prints the seed and the whole story.
- `../blog/random-run.test.ts` compares everything a reader can get with what was
  sealed, and tries to get at the rest.
- `reactor.test.ts` goes from the door to the channels on a real reactor.
- `pnpm test:engine` does it on a real Switchboard, with kills and outages.
