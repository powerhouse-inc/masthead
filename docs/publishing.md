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

| #   | Has to hold                                              | Otherwise                                                                    |
| --- | -------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 1   | Post and publication are ours, and the drive is closed   | Held, for admins. Tried again, since it can be put right                     |
| 2   | Approved                                                 | `markMissed` (`NOT_APPROVED`) once its slot has passed                       |
|     | Its time has come                                        | Nothing                                                                      |
|     | At most 2 hours late (`GRACE` in `lib/deliveries.ts`)    | `markMissed` (`TOO_LATE`)                                                    |
|     | Approved before its slot                                 | `markMissed` (`NOT_APPROVED`)                                                |
| 3   | `checkHistory`                                           | Held, for admins. Not tried again until somebody gives the post another time |
| 4   | The approvals are enough under today's rules and members | `returnToReview` with the reason, and then missed                            |
| 5   | No problem that stops it, and its address is free        | `returnToReview` with the reason, and then missed                            |
| 6   | Its files are there and are what the post says           | Fetched outside the locks, and then from line 1                              |
| 7   | Seal, `startPublishing`, a row for each place            | The next look finishes it                                                    |

A channel that is off, disconnected or gone stops only its own place, which
starts as `FAILED`. So does a file or an image that can't be had.

What a crash leaves between the steps of line 7:

- **sealed, not started:** nothing is out. The next look seals again, over it.
- **started, no rows:** the next look adds a row for each delivery without one.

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

"Post" is the status in the document. A dash means that it doesn't change.

| From (post, row)                      | What happens                                              | Post                          | Row                                        |
| ------------------------------------- | --------------------------------------------------------- | ----------------------------- | ------------------------------------------ |
| none                                  | Publishing starts                                         | `QUEUED`, `WAITING`           | `ready`, new id                            |
| none                                  | It starts, and this place can't go                        | `FAILED`                      | `ready`, new id                            |
| `QUEUED`/`WAITING`, `ready`           | Released, by a person's hand                              | `NEEDS_ACTION`                | -                                          |
| `QUEUED`/`WAITING`, `ready`           | Released, but the channel is off, gone or disconnected    | `FAILED`                      | -                                          |
| `QUEUED`/`WAITING`, `ready`           | Released, but the engine is off: waits up to 2 hours      | `QUEUED` with the reason      | - (later `FAILED`)                         |
| `QUEUED`/`WAITING`, `ready`           | Released: claimed                                         | `SENDING`                     | `claimed`                                  |
| `QUEUED`/`WAITING`, any               | The article was taken off the blog, and this points to it | `SKIPPED`                     | -                                          |
| `SENDING`, `claimed`                  | The channel is still on, and the account the same: handed | -                             | `handed`                                   |
| `SENDING`, `claimed`                  | The channel went off meanwhile                            | `FAILED`; `unsure`: `UNCLEAR` | `known`                                    |
| any, `claimed` by a past process      | A crash before the hand-over                              | -                             | `ready`, same id                           |
| `SENDING`, `ready`                    | The same, one step later                                  | as if `QUEUED`                | as if `QUEUED`                             |
| `SENDING`, `handed`                   | The engine answers                                        | -                             | `known`                                    |
| `SENDING`, `handed` by a past process | The engine is asked for the outcome                       | -                             | `known`, or `handed` while it says running |
| `SENDING`, `handed`                   | For an hour, nobody can say                               | -                             | `known`: unclear                           |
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
| all but `SENDING`, `SENT`           | Leave it out                          | `SKIPPED`        | -                                                      |
| `FAILED`                            | Change its text (through the door)    | `NEEDS_APPROVAL` | -                                                      |
| `NEEDS_APPROVAL`                    | Approve the change (through the door) | `QUEUED`         | `ready`, new id; its new text is sealed before it goes |
| the blog's `SENT`                   | Take it off the blog                  | -                | `off_at`; what waits for it is `SKIPPED`               |

Refused, with a reason: sending again what is `SENDING` or known to be out; a
teaser whose article was taken down (only "leave it out" is left); a repeat after
the channel moved to another account; leaving out a place that is out already.

`SENT` and `SKIPPED` are the end. A post whose places are all left out is a draft
again; if it is published anew, that is another round with new rows' contents and
new ids.
