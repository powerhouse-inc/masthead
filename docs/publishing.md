# Publishing: how an approved post goes out

Masthead looks at every due post, seals what was approved, starts the publishing
and sends each place once. The code is in `subgraphs/masthead-api/publishing/`.
This page is what its tests and its review go by.

**Four sentences that always hold**

1. Nothing goes out that wasn't approved exactly like that, images included, and
   nothing is sent, retried or linked from anything but its sealed copy.
2. Nothing goes out twice on a channel without a person's word, in all rounds of a post together. "Not sent" and "failed" are
   claims, said only with a proof, see "The proof".
3. Nothing gets stuck in silence: whatever can't go on is told to somebody who can
   do something about it, with what to do.
4. One post's or one channel's trouble holds up no other.

## Who holds what

| Where                    | What it says                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| The post's document      | What people see and decide: the status of each delivery            |
| `deliveries` (own table) | What happened to the send: one row for each post and channel       |
| `sealed` (own table)     | What goes out, word by word. Each try to seal has a row of its own |
| `media` (own table)      | The files of sealed copies, under names that nobody can guess      |
| `images` (own table)     | The images from other servers that a post shows, and their copies  |
| `held` (own table)       | Posts that aren't sent, and why, for admins                        |
| The engine's journal     | What became of a send that nobody waited for                       |
| `masthead_blog` (own)    | Where readers find what is out: see [The blog](#the-blog)          |

What everything else rests on:

- **Before a send:** claim the row, write `SENDING` into the post, note "handed
  over" in the row, then call the engine. So whatever isn't noted as handed over
  certainly wasn't sent.
- **Right before the engine starts,** in the channel's own line, which can take
  many minutes: this process still publishes, the channel is still there and on,
  the post isn't more than two hours late by now, and a repeat goes to the account
  of the try before. Then the account that it goes to is noted in the row, with a
  new token, which only whoever still has the row can do, and the time is looked at
  once more. From that note on, nobody can say that it wasn't sent: whoever has
  read the row before can't change it any more. Otherwise nothing starts. So a channel
  that is switched off gets nothing more, and of two processes that overlap, the
  one that has lost the row sends nothing.
- **After a send:** write the result into the row, then into the post. So a result
  that is known is never lost, and never asked for twice.
- **A query that was given up on can still come through,** minutes later. So a
  change of a row names the state and the token that it has seen, and nothing ever
  replaces a sealed copy.

## The proof

A place says "It wasn't sent", or is in any state after which it can be sent again
without a person's word, only if it is **proved** that no call of any round has
reached the engine, or still can. There are two proofs:

1. **The ledger shows that no call was ever begun.** The row is `ready` or
   `claimed`; or it is `handed`, and this process has it in its channel's line with
   the token from before the beginning. The change names that token, so it can't
   begin any more after that.
2. **The engine's final answer for exactly that try:** "not sent" or "refused".

And the row isn't `unsure`, which goes on from round to round. **A time limit, a
restart, and an answer that is missing, late or still being asked for are never a
proof.** Then it is `UNCLEAR`.

`proof.ts` is the only file that makes proofs, and the types refuse whoever has none:

- `noted` makes the result for a row, and wants a `TryEnded` for "not sent",
  "refused" and "stopped";
- `ready` makes a row free again, and wants a proof, or a doubt that `readyFor`
  looks at;
- `record` in `step.ts` writes into the post, and wants a `NeverOut` for `FAILED`.
  For `SKIPPED` it wants that or the words that say what may be out.

A row that is missing is a proof only if nothing speaks against it: a place that
was tried, or a post in a later round without any row, has lost its notes.

## One look at a post

`look(postId)` does the next thing for one post, and can be repeated at any time.
It takes the publication's lock and then the post's, and never holds them while
it waits for a network. The first line that doesn't hold ends it.

| #   | Has to hold                                                 | Otherwise                                                                    |
| --- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Post and publication are ours, and the drive is closed      | Held, for admins. Tried again, since it can be put right                     |
| 2   | Approved                                                    | `markMissed` (`NOT_APPROVED`) once its slot has passed                       |
|     | Its time has come                                           | Nothing                                                                      |
|     | At most 2 hours late (`GRACE` in `lib/deliveries.ts`)       | `markMissed` (`TOO_LATE`)                                                    |
|     | Approved before its slot                                    | `markMissed` (`NOT_APPROVED`)                                                |
| 3   | `checkHistory`                                              | Held, for admins. Not tried again until somebody gives the post another time |
|     | It could be read at all (`later`)                           | Asked again every 15 seconds. After 5 minutes admins are told                |
| 4   | The approvals are enough under today's rules and members    | `returnToReview` with the reason, and then missed                            |
| 5   | No problem that stops it, and its address is free           | `returnToReview` with the reason, and then missed                            |
|     | There was a copy of each outside image when it was approved | The same, and the images are copied for the next review                      |
| 6   | Seal every place, `startPublishing`, a row for each place   | The next look finishes it                                                    |

A post is held back until what holds it is over: it goes out, gets another time or
none, or is archived.

Before any lock, a change of the slots that broke off is taken back (`settle` in
`access.ts`). As long as that fails, a post that may lose its time again is held
(`mayMoveBack` in `replans.ts`), and nothing goes out by that time. A post that the
reactor can't find, or shows as it was a while ago, counts as a failure, too: only
a deletion takes it off the note. After 5 minutes the page tells admins.

Before line 3, a swap of times that a crash has cut in half is finished
(`swaps.ts`), unless one of its times is about to be taken back. If that isn't certain, both posts are held until a person has given
them a time. While one of the two can't be read, the other one is held, and it is
tried again every minute.

A channel that is off, disconnected or gone stops only its own place, which
starts as `FAILED`.

What a crash leaves between the steps of line 6:

- **sealed, not started:** nothing is out. The next look seals again, beside it.
- **started, no rows:** the next look adds a row for each delivery without one. It
  names the last copy from before the start that has the hash of what started.

`checkHistory` is asked outside the locks, once for each look: while somebody
disturbs its reads, it can take more than a minute. The answer counts only for the
revisions of the post and the publication that it was asked about. A look waits for
it for 5 seconds. After that others get their turn, and the post is looked at again
as soon as the answer is there.

`checkHistory` sees only what this reactor has judged again so far. The door is
the first barrier (`accepted.ts`), and this is the second one, not the only one.

## Sealed copies

`copies.ts` makes a copy from the approved post in line 6, and nothing that goes
out is made from anything else: no send, no try after that, no teaser, no article
on the blog. `{link}` and the addresses of files are the only things filled in
later, and a copy with a `{link}` left in it never goes.

**Which copy counts** is in the row: `copy_id` names it, and `content_hash` is the
hash that it has to have. A copy with another hash is refused at every look, and
the place is `FAILED`. A try to seal that comes through late is a row that nobody
names.

The texts come from `publishInput` in `lib/`, which the preview shows, too. **The
link never changes what a text means:** the Markdown is parsed with an address that
is always the same, and the real one takes its place in the result
(`lib/markdown-link.ts`). So `[our blog]({link})` is a link everywhere, and inside
another address the link is encoded. `{link}` as the name of a reference, in its
definition or as an image's address is refused before the review, because a channel
that reads the Markdown itself could take it for something else. As a second
barrier, a copy with an image that isn't Masthead's own never goes.

- **The post's own files** are looked at right after the start, outside the
  locks, for all places at once, also for teasers that go out in three days. Each
  has to be of the type and size that the post says. If one can't be had, its
  place is `FAILED` and says which. "Send it again" looks once more.
- **Images from other servers** are copied during the review, see below, and
  exactly those copies are sealed. Nothing is fetched at the slot. The checks before a review and the publisher put them into the text with the same function (`withCopies`), so what was approved can't fail there.
- A copy gets the next number when its files are in it, and when a **changed text**
  was approved. The old ones stay. Before a changed text is sealed, the history
  and the approval are checked again.
- If the history can't be read just now, or its check takes longer than 2 minutes,
  that is no answer: the place stays
  `QUEUED`, says why after 2 minutes, and is asked for again. Two hours after it
  was due it is `FAILED`, as everything is.
- A post that says something else than its copy, without a change that people
  reviewed, changes nothing: the copy goes out.
- If the copy is lost, nothing is sent, and the text says what to do.

## Images from other servers

Whoever runs the other server can show another image there at any time. So
people approve Masthead's copy, and the copy goes out (`images.ts`).

- **When:** the door notes the images in the table `images` together with each
  change of a post that is in review, and Masthead copies them once the door has
  answered. After the start, the same goes for a place whose text is changed.
- **One copy for each post and address, and nothing ever replaces it.** Another
  picture needs another address, and with it another approval.
- **An approval needs all copies.** It has to be dated after the last of them, or
  the person can't have seen it. Otherwise the door answers `PROBLEMS` with the
  code `image-not-copied`, and says which one and why. The publisher looks once
  more before it starts, and before it seals a changed place.
- **At most 100 images and 60 MB for each post,** all places together. More
  images stop a review (`lib/compose.ts`), and so does one that no copy can take
  the place of, because it is written over several lines or stands in code blocks
  many times. How large an image is, is known once it is copied: one that is too much for its post is `failed` and says so, and the post can't be approved. It is
  tried again once another one is taken out. All that the post shows is counted once
  more at each approval, because an image can have been put back.
- **Six at once for the whole Switchboard** (`turns.ts`), also after a start and by
  "try again", because each is in memory for a while. Posts take turns, and the
  time limit of a fetch begins with its turn.
- **A copy that nobody needs goes after 30 days** (`image-cleanup.ts`, once a day):
  if its post was just read, shows it in none of its texts since then
  (`unused_since`), and it was never sealed. A post that can't be read keeps
  everything.
- **What fails** is tried three times at once, and four times more within 45
  minutes if it may pass, such as a server that is down. After that, and at once
  for what can't work, such as a file that is no image, it is `failed` until a
  person wants it tried again.
- **After a crash** whatever is `wanted` is looked for every minute. This goes on
  with `MASTHEAD_PUBLISHING=off`, as it sends nothing.

| `images.state` | Means                                          | Next                                          |
| -------------- | ---------------------------------------------- | --------------------------------------------- |
| `wanted`       | To be copied, at `next_at`                     | `copied`; `wanted` with a reason; or `failed` |
| `failed`       | Not by itself any more, and `problem` says why | `wanted`, by a person                         |
| `copied`       | `name` is its file in `media`                  | Never anything else                           |

Members see them with `mastheadOutsideImages` and `mastheadOutsideImage`, and
whoever may change the post has one tried again with `mastheadCopyImage`.

## The states of a delivery

The row's state, and what is certain with it:

| Row       | Means                                                                                 |
| --------- | ------------------------------------------------------------------------------------- |
| `ready`   | Nothing is under way under this delivery id. With `unsure`, an earlier try may be out |
| `claimed` | About to be handed over. This try certainly wasn't sent                               |
| `handed`  | The engine may have it. Only the engine knows                                         |
| `known`   | The result is in the row                                                              |

`unsure` is set by an `unclear` result and stays with the delivery id. A person's
word is what lets such a delivery go again, with the same id and `repeat`. It is
in `word_at`, and each hand-over uses it up.

### Never twice, in whatever round

What counts is the post and the channel. A post can get to a channel again in many
ways:

- in the same round: sent again by itself or by a person, with a changed text, or
  after a crash;
- in a new round, after everything was left out: approved anew, archived and
  brought back, with the place taken out and put back, with other rounds between,
  or after a restart.

Two places hold the rule for all of them:

1. **`carriedOver` in `ledger.ts`,** where a new round takes over the row of an
   earlier one. That is the only place where a delivery is forgotten. If the
   earlier send may be out, its delivery id, its doubt, its time and its account go
   on in the new row. The engine and a call that comes back late then find it
   again. If it is certain that it has arrived, the new row says that, with a new
   id.
2. **`readyFor` in `hand-over.ts`,** which everything passes that is sent. It sends
   nothing while an earlier call for this post and channel can still arrive, and
   nothing that may be out without a person's word from after that call has ended.

So such a place is `UNCLEAR` as soon as the round starts, before anything goes, and
also if its channel is off or it still waits for its main post. A person looks at
the channel, and says that it is there, leaves it out, or sends this one. While the
earlier call can still arrive, their "send it again" is refused with
`STILL_WAITING`, and `stillWaiting` in `mastheadDeliveries` says why. It has ended
when it has come back, or when the process that made it is gone and the engine
doesn't go on with it. The blog is the one exception, and only for
an article that was taken down before it counted as sent: it goes out corrected
without a question, since its page replaces itself and there can't be two.

### Every way from one state to the next

"Post" is the status in the document. A dash means that it doesn't change. While
a row is `unsure`, every `FAILED` in this table is `UNCLEAR`.

| From (post, row)                                  | What happens                                                                  | Post                                               | Row                                        |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------ |
| none                                              | Publishing starts                                                             | `QUEUED`, `WAITING`                                | `ready`, new id                            |
| none                                              | It starts, and this place can't go                                            | `FAILED`                                           | `ready`, new id                            |
| `QUEUED`/`WAITING`, `ready`                       | Released, by a person's hand                                                  | `NEEDS_ACTION`                                     | -                                          |
| `QUEUED`/`WAITING`, `ready`                       | Released, but the channel is off, gone or disconnected                        | `FAILED`                                           | -                                          |
| `QUEUED`/`WAITING`, `ready`                       | Released, but the engine is off                                               | `QUEUED` with the reason, and the same `at`        | -                                          |
| `QUEUED`/`WAITING`, `ready`                       | It was due more than 2 hours ago (`GRACE`), see below                         | `FAILED`: when it was due, and why it wasn't sent  | -                                          |
| `QUEUED`/`WAITING`, `ready`                       | Released: claimed                                                             | `SENDING`                                          | `claimed`                                  |
| `QUEUED`/`WAITING`, any                           | The article was taken off the blog, and this points to it                     | `SKIPPED`                                          | -                                          |
| `QUEUED`/`WAITING`, `ready`                       | A file of its copy can't be had, or isn't the approved one                    | `FAILED`, which one and why                        | -                                          |
| `QUEUED`/`WAITING`, `known`: sent                 | Only an older copy of the post says so, such as a backup                      | what the result means                              | -                                          |
| `SENDING`, `claimed`                              | The channel is still on, and the account the same: handed                     | -                                                  | `handed`                                   |
| `SENDING`, `claimed`                              | The channel went off meanwhile                                                | `FAILED`; `unsure`: `UNCLEAR`                      | `known`                                    |
| any, `claimed` by a past process                  | A crash before the hand-over                                                  | -                                                  | `ready`, same id                           |
| `SENDING`, `ready`                                | The same, one step later                                                      | as if `QUEUED`                                     | as if `QUEUED`                             |
| `SENDING`, `ready`                                | For an hour, and it never got further                                         | `FAILED`; `unsure`: `UNCLEAR`                      | -                                          |
| `SENDING`, `claimed`                              | What has to be known first can't be had within 2 minutes, such as the account | `QUEUED` with the reason, as after "not sent"      | `known`: not sent                          |
| `QUEUED`/`WAITING`, `ready`                       | Released, but something is broken for this place, such as its copy            | the same, with a reason; `FAILED` after an hour    | -                                          |
| `SENDING`, `handed`                               | It is its turn, and its channel is off, gone or disconnected                  | `FAILED`; `unsure`: `UNCLEAR`                      | `known`                                    |
| `SENDING`, `handed`                               | It is its turn, and the Switchboard is stopping                               | `QUEUED`, tried again after the start, if in time  | `known`: not sent                          |
| `SENDING`, `handed`                               | The engine answers                                                            | -                                                  | `known`                                    |
| `SENDING`, `handed` by a past process             | The engine is asked for the outcome                                           | -                                                  | `known`, or `handed` while it says running |
| `SENDING`, `handed`                               | For an hour, nobody can say, or asking fails, the blog too                    | -                                                  | `known`: unclear                           |
| `SENDING`, `handed`                               | It has begun more than an hour ago, and this process still waits              | `UNCLEAR`, and says that the line is closed        | `known`: unclear                           |
| `SENDING`, `handed`                               | The engine has been asked for 2 minutes, and it was handed over an hour ago   | `UNCLEAR`. A late answer still counts              | `known`: unclear                           |
| `UNCLEAR`/`FAILED`, `known`                       | That send comes back all the same, and the post is out                        | what the result means                              | `known`: sent                              |
| `UNCLEAR`, `known`: unclear                       | That send has ended, and it still isn't clear                                 | `UNCLEAR` with a new `at`: look once more          | `known`: unclear                           |
| `SENDING`, `handed`                               | It has waited in its channel's line for more than an hour                     | `SENDING`, and says so                             | -                                          |
| `SENDING`, `handed`, and in this process's line   | It still waits there 2 hours after it was due                                 | `FAILED`; `unsure`: `UNCLEAR`                      | `known`: stopped                           |
| `SENDING`, `handed`: the blog                     | Nobody knows whether the article is there, 2 hours after it was due           | `UNCLEAR`. The blog isn't asked, as that posts it  | `known`: unclear                           |
| `QUEUED`/`WAITING`/`FAILED`, no row of this round | An earlier round's send may be out                                            | `UNCLEAR`, and where to look                       | `known`: unclear, same id                  |
| `QUEUED`/`WAITING`/`FAILED`, no row of this round | An earlier round's send is out                                                | `UNCLEAR`, and says so                             | `known`: earlier, new id                   |
| `UNCLEAR`, `known`: unclear, of an earlier round  | That send comes back, or the engine knows that it was sent                    | `UNCLEAR`, and says that an earlier version is out | `known`: earlier, new id                   |
| no row, and it was tried or in an earlier round   | The tables were lost                                                          | `UNCLEAR`                                          | `known`: unclear                           |

**Before a repeat,** that is while a row is `unsure`, the engine is asked once
more about the try before. It can say that it was sent after all, and then nothing
goes out. If the channel has another account by now, or nobody knows its name, the
result is "stopped", and a person decides again. Only a channel without a sign-in
page can go by its connection.

**A send that never comes back** keeps its channel's line until the call ends or
the Switchboard is restarted. People can decide about its place after an hour, but
"send it again" only once the call is over.

**A person's word counts only for what they saw.** It names the `at` of the place
that was on their screen, and its status if the caller gives it, and is noted as
old as that (`word_at`). When a call ends and it still isn't clear, the place gets
a new `at` and says so, so an older word is a `CONFLICT`. If the engine's journal
has an end from after `word_at` that the post didn't know of, nothing is sent, and
they look once more.

A call can also end with the process that made it. So after each start, the engine is
asked once about every place that is `UNCLEAR` (`askOnce`), as soon as it can answer.
If the call has ended since the place said so, the place gets a new `at` as well. So
whoever has the Switchboard restarted, as the text advises, and then looks, is
heard at the first press.

**`NEEDS_ACTION` becomes `SENT` by itself** if the post is out, only its link was
missing, and nobody waits for that any more.

**How late something may go.** Up to 2 hours after it was due, whatever has
happened in between: a crash at any step, an outage, a line, or tries that failed.
After that it goes only if a person says so. The row has a time of its own for
that, `due_at`, and `due.ts` says where it comes from:

| What                                            | It is due                                                     |
| ----------------------------------------------- | ------------------------------------------------------------- |
| A place that waits for nothing                  | At the post's time in the calendar, plus its delay            |
| A teaser, or a copy that names the main post    | When the main post really went out, plus its delay            |
| "Send it now", or an approval of a changed text | At that moment                                                |
| A channel has said when to come back            | Then, counted from its answer and not from when that was read |

It never comes from a date that Masthead has noted about its own work, such as the
delivery's `at`, `not_before` or `publishingStartedAt`: after an outage, those
would make a place due anew. Publishing can begin up to 2 hours late, and that
counts, too.

**When the main post went out** is what the engine's journal says of its run
(`endedAt`), and `SENT` has it as its `at`. Without that, a teaser goes no earlier
than the latest that it can have been, and is late by the earliest: the hand-over.
So if a link is pasted hours after Masthead has sent the post, its teasers ask
first.

**A main post that people publish by hand** is out from the moment in which somebody
saves its link. Its teasers go after their delay from then on, without asking,
however late that is.

**If a person says of a place that Masthead sends itself that the main post is
there,** that says nothing of when it went out. After a restore it can have been days
ago, and its teasers can be out as well. So it counts from the last time at which it
can't have been out yet: the hand-over, or else the time at which it was due. Its teasers go by themselves only if that is less than their
delay and two hours ago. Otherwise they ask, also if somebody has really published
it just now.

A place by hand is asked for at any time.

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

| From                                                                    | Who does what                                          | Post                  | Row                                                    |
| ----------------------------------------------------------------------- | ------------------------------------------------------ | --------------------- | ------------------------------------------------------ |
| `FAILED`                                                                | Send it again                                          | `QUEUED`              | `ready`: a new id after "refused", else the same       |
| `UNCLEAR`                                                               | Looked, it isn't there: send it again                  | `QUEUED`              | `ready`, same id, `unsure`: goes with `repeat`         |
| `UNCLEAR`, `NEEDS_ACTION`, `FAILED`                                     | It is there                                            | `SENT`                | `known`: sent                                          |
| all but `SENT`, `SKIPPED` and `NEEDS_APPROVAL`, while publishing is off | It is there                                            | `SENT`                | `known`: sent                                          |
| all but `SENDING`, `SENT`                                               | Leave it out. That says nothing of whether it is there | `SKIPPED`             | -                                                      |
| `SENDING`, while publishing is off                                      | Leave it out. It may be out, and says so               | `SKIPPED`             | `unsure`                                               |
| all but `SENDING`, `SENT`, if the row is `known`: sent                  | Leave it out                                           | `SENT` without a link | -                                                      |
| `FAILED`                                                                | Change its text (through the door)                     | `NEEDS_APPROVAL`      | -                                                      |
| `NEEDS_APPROVAL`                                                        | Approve the change (through the door)                  | `QUEUED`              | `ready`, new id; its new text is sealed before it goes |
| the blog's `SENT`                                                       | Take it off the blog                                   | -                     | `off_at`; what waits for it is `SKIPPED`               |
| the blog's, from `SENDING` on, until it is `SENT`                       | Take it off the blog, or leave it out                  | `SKIPPED`             | `off_at`; what waits for it is `SKIPPED`               |

**A pasted link** is saved in the one form that everybody reads the same
(`lib/post-link.ts`): https, at most 2,000 characters, no space, no invisible
character and no `{link}`. It has to be on the channel's address, lead to no
draft, sign-in or start page, and answer. Two things only a person can know: that
a link works whose server lets nobody look, and that it is theirs if the channel
has no address to compare it with. Then the answer is `LINK_UNSURE` with the
link's host. `hasOpened` counts only from somebody who was asked about exactly
this link in the last day. What a channel gives back as its link has the same
form, or it counts as none.

**Taking an article down** works from its hand-over on, whatever its site says and
whether or not publishing is on. The row comes first, since readers' pages go by
it, and the publisher finishes the post if a crash comes in between. An article that
never counted as sent leaves its place `SKIPPED`: no teaser has gone out, so the
post is a draft again if nothing else has, and can be corrected.

Refused, with a reason: sending again what is `SENDING` or known to be out, or while an earlier send can still arrive; a
teaser whose article was taken down (only "leave it out" is left); a repeat after
the channel moved to another account; leaving out a place that is out while others
wait for its link.

`SENT` and `SKIPPED` are the end. A post whose places are all left out is a draft
again. If one of them may be out, because its row was `unsure`, the delivery says
so in `error`, and the draft in `returnReason`. If it is published anew, that is
another round. What may be out goes on in it, see above.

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
- Each query and call of a round has 30 seconds, and so has every query of the
  ledger. One that never answers fails the round, and the next one goes on. An
  engine that doesn't answer counts as off, so the blog doesn't wait for it.
- `wake(postId)` looks at once, for whoever has just changed something. It must
  not be called while holding a lock, and nobody waits for it.

**The index keeps a row until it is proved that its document is deleted.** That
something can't be found proves nothing: the reactor can be reading its documents in
again. Then the row stays, the document is looked for again after 5 seconds and at
growing distances, and the table `missing` says since when. After five minutes
admins see such a post in `mastheadHeld`, and whoever runs the Switchboard in the
troubles below. The publisher reads the post itself before it does anything, so
nothing goes out by a row alone.

What may keep posts from going out is said once in the log and in
`mastheadFeatures.publishingTroubles`: an index that hasn't swept for half an
hour, an engine that is off, a clock that has jumped, posts that can't be looked
at or found, a database that doesn't answer, and, whatever the reason, that no round has
ended for five minutes.

With `MASTHEAD_PUBLISHING=off` the timer isn't started, `wake` does nothing, and
"publish now" and "send it again" are refused with `PUBLISHING_OFF`. Nothing is
sent, and no row changes by itself. People can say of every place that isn't
`SENT` that it is there, whatever the post says: after a restore, only they can
know. They can leave out what is `SENDING`, too, as it never gets clear then. See `docs/operations.md` for what it is for.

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

Each step has a time limit. It may throw if the database fails or hangs: that
counts as no answer yet, and the publisher asks again. After 10 minutes a person
is told. It is asked again after every restart, so asking twice must change
nothing.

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
| `sites`                 | The address of a site of one's own, what to call there, and the secret  |
| `calls`                 | The calls to it, for 30 days. `articles.told` is what it has heard last |

**The publication** is shown as it was sealed with the newest article: its name,
tagline, language and time zone. Its document only says where the blog is and
whether it is on. Before the first article is out, there is no blog.

**Old addresses.** Which publication has an address is in the API's own table
`addresses` (`../addresses.ts`), so no two blogs ever answer at one. An address that a
blog leaves goes on leading to it if anything was ever out there. Another
publication gets it only if its admin insists, and a new one never by itself. Until
its own first article is out, the old links still lead to the blog from before.

**What readers may cost.** Everything public, that is pages, files and the public
subgraph, goes through one gate (`lib/blog/gate.ts`). 4 requests work at once, the
others wait for up to 3 seconds, and get 503 with `Retry-After` then. While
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
  refused. Whoever publishes by hand can load it from when it is their turn. Files
  of an earlier round of the post stay, as its row says only what became of the
  latest one.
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

- `random-run.test.ts` plays many posts, images, results, people and crashes at
  random and checks the four sentences. In runs of their own nothing fails, and
  there everything has to end as sent, and on time. `MASTHEAD_ROUNDS` and `MASTHEAD_SEED` make it longer
  or another one. If it fails, it prints the seed and the whole story.
- `release.test.ts` has a table of what may go when, and `image-review.test.ts`
  what people can approve.
- `../blog/moving-run.test.ts` moves weekly slots with their posts, ends the process in
  the middle of that, and lets writes fail, with the real blog.
- `../blog/random-run.test.ts` compares everything a reader can get with what was
  sealed, and tries to get at the rest.
- `reactor.test.ts` goes from the door to the channels on a real reactor.
- `pnpm test:engine` does it on a real Switchboard, with kills, outages, a restore
  and another server that changes its image.
