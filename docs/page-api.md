# What the page gets from the API

The app talks to a `Newsroom` (`editors/masthead/lib/newsroom.ts`). This page is the contract from which the real one is built: which call keeps each promise, and what the page has to do for it.

- `scripts/page-example/page.ts` is a page without a screen that does all of this, in some 200 lines. `pnpm test:page` lets two of them work on a post on a real Switchboard.
- `lib/page-copy.ts` puts an answer into the page's copy, and has the types of the answers.
- The AI calls are in `docs/ai-api.md`.

All calls go to `<switchboard>/graphql/masthead-api`, with the person's bearer token from Renown. **The page reads the publication and its posts from here, not from Connect's synchronized copy.** Connect opens the drive, and signs people in and what they do.

## The copy

`mastheadRoom` gives a member the publication and its posts. Without `since` it is everything, with it only what has changed since that answer.

```graphql
query Room($driveId: String!, $since: String, $from: DateTime) {
  mastheadRoom(driveId: $driveId, since: $since, from: $from) {
    mark
    isAll
    time
    from
    me {
      id
      name
      role
    }
    publication {
      id
      revision
      state
      rules {
        requiredApprovals
        allowSelfApproval
        reviewers
      }
    }
    around {
      ai {
        key
        missing
        ownKeyMissing
        text {
          model
          mayKeep
          privacy
          problem
        }
        image {
          model
          mayKeep
          privacy
          problem
        }
        video {
          model
          mayKeep
          privacy
          problem
        }
        videosLostOnNewKey
        videosLostOnKeyRemoval
      }
      workflowsMissing
      workflowsNearby
      rolesByMastheadOnly
      driveAddress
      blogAddress
      warning
    }
    posts {
      id
      revision
      changedAt
      state
      approved
      authors
      changedBy
      outside
      mayBeOut {
        channelId
        state
        at
        url
      }
    }
    gone
    here {
      postId
      personId
      isWriting
    }
  }
}
```

1. Ask without `since`, and put the answer in with `withAnswer(null, answer)`.
2. Ask again every three seconds or so, with `since` as the `mark` of the last answer that is in. `withAnswer(copy, answer)` puts it in. A page in the background can ask less often.
3. **Ask one at a time.** An answer to an older question, put in after a newer one, would take the copy back.

What holds for every answer:

- All of it was so at one moment. `approved`, `authors`, `changedBy`, `outside` and `mayBeOut` belong to the post's `revision`, and `rules` to the members in `publication`. A trade of two times, or a slot that moves with its posts, is all in it or not at all, but for what couldn't be put back yet: see `mastheadReplan`.
- `revision` never goes back. `outside` and `mayBeOut` can change without a new one.
- **Whatever was answered before the question is in the answer.** So after each change the page asks once more, and ends the action when that answer is in the copy. Nothing has to be compared. A question that was on its way already doesn't count.
- What the answer doesn't name hasn't changed: `publication` and `around` are null then, and `posts` is short. `withAnswer` leaves those the same objects.
- `isAll: true` means that this is everything, and that nothing of the old copy counts any more. It comes for the first question, and for a `mark` that the Switchboard doesn't know, such as after a restart. The page puts it in like any other. Words that somebody is writing are the page's own, and stay.

**Older posts.** What is published or in the archive, and hasn't changed for four weeks, is left out at first. `from` in the answer is `older.since`; null means that nothing is missing, and `older` is left out. `older.load(from)` asks once with that `from`. At most 500 come at once, the newest first, so ask again while `from` in the answer is later than what was asked for. From then on they are part of the copy, and `from` needn't be sent again. **After a restart** the first answer has at most 500 of them, and a later `from` than the page had before. If `isAll` comes with a later `from`, ask on with the `from` of before (with `1970-01-01T00:00:00.000Z` if that was null), until the answer's is no later than that, or null. Until then `older.since` is what the last answer says.

**The clock.** `offset` is `time` minus the middle between the moments when the question left and the answer came. `syncTime` asks once more, or calls `mastheadTime`.

**Who is here.** While a post is open, call `mastheadLookAt` when that begins, when `isWriting` changes, and every ten seconds. It counts for half a minute. `page` is something random for each open tab. With `postId: null` it ends. Nothing waits for it, and nobody has to hear of a failure. `here` never names the person themselves.

```graphql
mutation LookAt(
  $driveId: String!
  $postId: OID
  $isWriting: Boolean
  $page: String
) {
  mastheadLookAt(
    driveId: $driveId
    postId: $postId
    isWriting: $isWriting
    page: $page
  )
}
```

### If a question fails

What it leads to depends on whether the page has a copy already. **Once it is `ready`, only being signed out or no longer being a member takes the copy away:** the texts that somebody is writing are lost with it. Every time a Switchboard starts, it answers with other failures for a while, and they say nothing about the person.

| What comes back                                                                       | Before the first copy                    | Once `ready`                                                |
| ------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------- |
| `UNAUTHENTICATED`, or Connect has nobody signed in any more                           | `signed-out`                             | `signed-out`                                                |
| `FORBIDDEN`, `NOT_A_MEMBER`                                                           | `not-a-member`                           | `not-a-member`                                              |
| `NOT_READY`: it is starting, or lacks settings                                        | `not-ready`, with `mastheadFeatures`     | Stays `ready`, `online` is false                            |
| `NOT_SET_UP`: this drive has no publication                                           | `no-publication`, with `mastheadMe`      | Stays `ready`, `online` is true. Actions end in the message |
| `DRIVE_OPEN`, `DRIVE_LINKED`, `OTHER_MODE`                                            | `failed`, with the message               | Stays `ready`, `online` is true. Actions end in the message |
| No answer, or one that isn't from this API: no JSON, no `data` and no `errors`, a 401 | Stays `loading`, `failed` after a minute | Stays `ready`, `online` is false                            |
| `GRAPHQL_VALIDATION_FAILED`: right after a start the API can be missing for a moment  | The same                                 | The same                                                    |
| Every other code                                                                      | The same                                 | Stays `ready`, `online` is true                             |

- **In every row but the first two the page asks again by itself,** at its usual pace and with the `mark` that it has, also while it shows `not-ready` or `failed`. The first copy that comes makes it `ready`, and `online` true. After a restart that is everything once, with `isAll`: the copy is replaced, and what people are writing stays.
- **A 401 without a `code` in `extensions`** also comes when the Switchboard can't reach Renown, so it doesn't sign anybody out. Ask with a new token from Connect. Only Connect knows whether somebody is still signed in.
- An action that meets a failure for which `online` is false counts as one without an answer: see "If no answer comes" below.

## Changing a post

People sign what they do to a post, and `mastheadSend` passes it on: all actions of a call, or none.

```graphql
mutation Send(
  $postId: OID!
  $actions: [JSONObject!]!
  $expectedRevision: Int
  $seenReviews: Int
  $seenPlaces: [MastheadSeenPlaceInput!]
  $seenBrief: String
) {
  mastheadSend(
    postId: $postId
    actions: $actions
    expectedRevision: $expectedRevision
    seenReviews: $seenReviews
    seenPlaces: $seenPlaces
    seenBrief: $seenBrief
  ) {
    postId
    revision
    changedAt
    madeOn
    contentRevision
    status
  }
}
```

`madeOn` and `contentRevision` are the text's revision right before and after the change, which is what `Revised` wants.

### Signing and dating

1. Make the action with `Post.actions`. `by` is the person's address in lower case.
2. **Date it** by the server's clock and 250 ms behind the estimate, but later than the post's `changedAt`. The first action at that moment, each next one a millisecond later. The same text stands in `timestampUtcMs` and in `at` of the input. More than 100 ms ahead of the server, or a minute behind it, is `CLOCK`.
3. **Sign it** for the post's id and the branch `main`. `context.signer` holds `actionSignerIdentity(signer)` and one signature, and nothing else of the signed-in user: a credential would stay in the post's history, so the API refuses it.
4. On `CLOCK`, sign again. `extensions` has the server's `time`, `after`, and the current `contentRevision`.
   - Take the offset from `time`.
   - If `after` is later than `time`, wait for the difference. If that is more than two seconds, the server's clock was put back: show the message, and don't try again.
   - Date the first action at 250 ms before `time`, but at least a millisecond after `after`.
   - Give up after five times.
5. **Sign again with the same words, the same ids and the same hash that the person had before them.** A review names the `contentHash` of the text that was read, whatever the text is by now. Taken from the newest post, it would approve words that nobody has read, and the server can't tell.

**If no answer comes,** send the very same signed call again, for up to a minute: it counts once, and gets the first answer. Signed anew, it is another one: a comment then needs the same `id`, or it stands there twice.

**A no to a second try can come before the server has looked for the first one:** `NOT_A_MEMBER`, `POST_NOT_FOUND`, `FORBIDDEN`, `BUSY`, `FAILED` and `INTERNAL_SERVER_ERROR`. It says nothing of what became of the first. Ask for the copy, and send the same signed call again. If the no stays, tell the person that nobody knows whether it worked. Never sign anew for it.

**What waits for a service** (connecting and testing a channel, the AI key, ideas and models) gets 60 seconds, and no second call while the first one runs. Without an answer, only that service is away: `online` becomes false only if an ordinary question gets none.

### What to name

Always as it was on the person's screen when they did it, not as the copy is by now.

| Actions                                                          | Name                                                                                                                                                             |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EDIT_CONTENT`, `EDIT_DESTINATION`, `REMOVE_DESTINATION`         | `expectedRevision`: the `contentRevision`. `seenReviews`: `reviews.length`, at least while the post is in review or approved                                     |
| `UPDATE_MEDIA`, `REMOVE_MEDIA`                                   | The same                                                                                                                                                         |
| `SET_DESTINATIONS`                                               | The same, and `seenPlaces`: every place with `channelId` and `delayMinutes`. Leave out the texts that haven't changed                                            |
| `EDIT_BRIEF`                                                     | `seenBrief`: the brief that it was made from, letter by letter. Not taken without it                                                                             |
| `ADD_MEDIA`, `SET_COVER`                                         | `seenReviews`. No revision: they go through whatever others write. The next edit names `contentRevision` only if `madeOn` was the page's own                     |
| `SUBMIT`                                                         | `expectedRevision`: the `contentRevision` on the screen. `seenPlaces`: every place with its `delayMinutes`, since another delay gives the text no other revision |
| `WITHDRAW`, also with `SUBMIT` in one call                       | `expectedRevision` and `seenReviews`. Not taken without both                                                                                                     |
| `ARCHIVE`                                                        | `expectedRevision` and `seenReviews`                                                                                                                             |
| `REVIEW`, `REVIEW_DESTINATION`                                   | `seenReviews`. In the action: the hash of what was read (`fingerprint`, `destinationFingerprint`), and `rules` from the copy                                     |
| `REOPEN_DESTINATION`                                             | `seenPlaces`: its `channelId` and the `at` of its delivery. Not taken without it                                                                                 |
| `ADD_COMMENT`, `REMOVE_COMMENT`, `REMOVE_OWN_COMMENT`, `RESTORE` | Nothing                                                                                                                                                          |

### `CONFLICT`

Nothing was changed. Ask for the copy, and take `newer` from it: that is the one place where it comes from. `extensions` tells what it is about:

| In `extensions`                             | It is about               | What the page does                                                                                                                                                                                                                                       |
| ------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channelId`                                 | A place                   | Shows it again                                                                                                                                                                                                                                           |
| `brief: true`                               | The brief                 | Compares both                                                                                                                                                                                                                                            |
| `contentRevision` is another than was named | The text                  | `afterConflict` tells whether it is with oneself. Otherwise the person compares both                                                                                                                                                                     |
| None of these                               | A review that has come in | For a comment or a review whose text is the same, and nobody has asked for changes: sends it once more with the new number. For a change: asks first if the post is approved now, and otherwise sends it once more. `isReviewSince` tells it from a text |

### Files

`addMedia` first sends the file to the Switchboard's own routes, with the same bearer token.

1. `POST /attachments/reservations` with `{ mimeType, fileName, extension, clientHash, sizeBytes }`. `clientHash` is the SHA-256 of the file in hex. 201 gives `{ reservationId }`. 409 means that the file is there already: go on with step 3.
2. `PUT /attachments/reservations/<reservationId>` with the bytes, as `application/octet-stream`.
3. Send `ADD_MEDIA` with `ref: "attachment://v1:<hash>"`.

After a `CONFLICT` only step 3 is repeated. Keep the reference for each `File`.

**To show one,** for `loadMedia`: `GET /api/@froid1911/masthead/files/<driveId>/<postId>/<hash>` with the bearer token gives the file itself, to members of the publication only. The post has to have the file, now or in its approved version, so find one in the copy that does. Load it with `fetch`, and show it from a `blob:` address: an `<img>` can't send the token. 404 and 503 say why in `{ error }`. Right after `ADD_MEDIA` it can be missing for a moment: try again a few times. The Switchboard's own `/attachments/<hash>/download-target` isn't used, since it needs a secret that not every Switchboard has. What AI has made and is in no post yet comes from `mastheadAiFile`.

## Everything else

These aren't signed by the person: the Switchboard does it for them. After each, ask for the copy.

**A new post.** `origin` is 16 to 200 random characters that stand for this one post, however often it is sent. `body` is a text to begin with, and `aiAssisted` says that AI helped with it. Every later change of the text is signed.

```graphql
mutation CreatePost(
  $driveId: String!
  $origin: String!
  $title: String!
  $destinations: [MastheadDestinationInput!]
  $slot: MastheadSlotInput
) {
  mastheadCreatePost(
    driveId: $driveId
    origin: $origin
    title: $title
    status: DRAFT
    destinations: $destinations
    slot: $slot
  ) {
    postId
    contentRevision
    slotAt
    slotId
    withoutSlot {
      code
      message
    }
  }
}
```

**A time.** `SLOT_TAKEN` names the other post in `extensions.postId`. For a trade, `seen` has the times that the person saw, and makes a second press count once.

```graphql
mutation Schedule($postId: OID!, $slotAt: DateTime!, $slotId: OID) {
  mastheadSchedule(postId: $postId, slotAt: $slotAt, slotId: $slotId) {
    revision
  }
}
```

```graphql
mutation Swap($postA: OID!, $postB: OID!, $seen: MastheadSeenTimesInput) {
  mastheadSwapSlots(postA: $postA, postB: $postB, seen: $seen) {
    postId
    revision
  }
}
```

**A slot, or the time zone, together with the posts.** `slot` or `settings`, not both. `seen` is every post that `seenIn` in `lib/planned.ts` gives for the change, worked out by the server's time: `plannedIn`, then `replanned`, then `seenIn`. `REFUSED` has the `postId` of the first post that isn't so any more, for the page to name it. All of it happens, or nothing, also if the Switchboard stops in the middle: then the posts are put back before anybody asks again. `slot` needs the `id` of a slot that is there; a new one has no posts to move, and `mastheadSaveSlot` adds it.

- **If posts can't be put back,** Masthead tries again until they are. Meanwhile slots, the time zone and the times of these posts answer `BUSY`, and everything else works. For a moment the copy can show some of these posts at their new times and the slot at its old one.
- **A post that began to go out in the middle** stays at its new time. `around.warning` names it to admins for a week.

```graphql
mutation Replan(
  $driveId: String!
  $slot: MastheadSlotChangeInput
  $settings: MastheadSettingsInput
  $seen: [MastheadSeenPostInput!]!
) {
  mastheadReplan(
    driveId: $driveId
    slot: $slot
    settings: $settings
    seen: $seen
  )
}
```

**A setting, a member, a slot, a preset, a channel.** Each has a mutation that answers `true`, or the new id.

```graphql
mutation AddMember(
  $driveId: String!
  $id: OID!
  $name: String!
  $role: MastheadRole!
) {
  mastheadAddMember(driveId: $driveId, id: $id, name: $name, role: $role)
}
```

**A connection.** `needsKeys` is true where only connecting again with keys helps, and no sign-in on the channel's page. `redirectUri` of the form is `callbackAddress`. Removing or disconnecting a channel, and connecting it, can answer `INCOMPLETE`: the same call again finishes it.

```graphql
mutation Connect(
  $driveId: String!
  $channelId: OID!
  $fields: [MastheadFieldInput!]!
) {
  mastheadConnect(driveId: $driveId, channelId: $channelId, fields: $fields) {
    state
    account
    readers
    countedAt
    problem
    signIn
    needsKeys
  }
}
```

**An address that another publication had before.** `mastheadUpdateSettings` with a `slug` can answer `SLUG_USED_BEFORE`: another publication on this Switchboard used to have it, and once an article is out here, old links to that one lead to this blog.

1. Show the message, and ask the person whether they want the address all the same.
2. If so, send the same call again with `takeOver: true`. Never send that without having asked.

```graphql
mutation TakeOver($driveId: String!, $slug: String!) {
  mastheadUpdateSettings(driveId: $driveId, slug: $slug, takeOver: true)
}
```

`mastheadReplan` takes `takeOver` in its `settings`, and gives the same two answers. `SLUG_TAKEN` is something else: another publication has the address now, and nobody can take it over. `mastheadCreatePublication` chooses an address by itself, one that nobody has or had, so the page asks nothing there. Old addresses of articles are the blog's own business: whoever opens one is led on.

**A site of the publication's own.** `mastheadSite` gives every member the addresses. To editors and admins, `lastCall` says what became of the last call to that site. `ok` is null while Masthead still tries, and `problem` says why the last try failed. Show it where the site is set, and where an article is taken off the blog: until the site has heard, it may still show the article. `refreshUrl` and `hasSecret` are null for all but admins.

```graphql
query Site($driveId: String!) {
  mastheadSite(driveId: $driveId) {
    blogAddress
    feedAddress
    address
    refreshUrl
    hasSecret
    lastCall {
      event
      at
      tries
      ok
      problem
    }
  }
}
```

An admin sets it with `mastheadSetSite`. Both addresses are set together, and one that is left out is taken away. `secret` comes only in the answer that has made it: show it with a button to copy it, and say that it won't be shown again. `warning` comes if Masthead can't open the site itself, for example because its name leads into the network there. The address is set all the same: show the warning below it. `SITE_ADDRESS` and `REFRESH_URL` say which field is wrong, and why.

```graphql
mutation SetSite(
  $driveId: String!
  $address: String
  $refreshUrl: String
  $newSecret: Boolean
) {
  mastheadSetSite(
    driveId: $driveId
    address: $address
    refreshUrl: $refreshUrl
    newSecret: $newSecret
  ) {
    address
    refreshUrl
    secret
    warning
  }
}
```

**A missing public address.** `publicAddressMissing` of `mastheadFeatures` says so if the Switchboard has no public https address. Then links to the blog lead nowhere, teasers of blog posts don't go out, and channels can't load images. Show it to admins where they plan posts and set the blog's site, so that they know before anything is due.

```graphql
query PublicAddress {
  mastheadFeatures {
    publicAddressMissing
  }
}
```

## Publishing

### Images from other servers

`outside` of a post in the copy says what has become of them: `url`, `state` and `why`. It is empty until the post is sent for a review. While one isn't `COPIED`, an approval answers `PROBLEMS` with the code `image-not-copied`.

`loadCopy` is this, for members only: `data` in base64 becomes an address with `URL.createObjectURL`. `IMAGE_NOT_FOUND` means that the post doesn't show the image any more, or that it isn't copied yet.

```graphql
query Copy($postId: OID!, $address: String!) {
  mastheadOutsideImage(postId: $postId, address: $address) {
    mimeType
    size
    data
  }
}
```

`copyAgain` is this, for whoever may change the post. The answer is `COPYING`, or `COPIED` if there is a copy already.

```graphql
mutation CopyAgain($postId: OID!, $address: String!) {
  mastheadCopyImage(postId: $postId, address: $address) {
    state
    reason
  }
}
```

### Where a post may be out already

`mayBeOut` of a post in the copy lists the channels on which it is out, or may be: `SENT`, `SENDING` (there is no answer yet) or `UNCLEAR` (nobody knows whether it arrived), each with the time and the link if they are known. It is empty for most posts.

**It also counts for a draft, a post in review and an approved one.** Those were published before: some place was left out although nobody knew whether it had arrived, and then the post became a draft again. `returnReason` says so only until the post is sent for a review. So show `mayBeOut` to whoever reviews it, beside `outside` and before the button that approves: "This may be out on LinkedIn already, since 5 January, 10:00. Look there first." The page makes it a part of what has to be read (`lib/may-be-out.ts`). Nothing that somebody signs names it, so `approve` asks for the copy once more, and ends in `REFUSED` if there is something new in it. An approval works all the same. At its time Masthead asks about these places before it sends anything there.

An article that was taken off the blog isn't in the list.

### A place that needs a decision

What the person can do is in `mastheadDeliveries`, for editors and admins. The page asks while a post that is going out is on the screen: again when its `revision` or its `mayBeOut` changes, and every 15 seconds (`editors/masthead/lib/use-known.ts`). An answer counts only for a delivery with the same `at` and `status`, and until it is there, the buttons wait. `held` says why the whole post isn't sent.

```graphql
query Deliveries($postId: OID!) {
  mastheadDeliveries(postId: $postId) {
    held {
      reason
      since
      passes
    }
    deliveries {
      channelId
      status
      error
      at
      triedAt
      account
      nextTryAt
      isOverdue
      canRetry
      stillWaiting
      canConfirm
      needsLink
      canSkip
      where
      steps
      copy {
        title
        text
        html
        link
        media {
          url
          alt
        }
      }
    }
  }
}
```

`copy` is what somebody publishes by hand: the sealed copy, with Masthead's own files. The page never makes that text anew from the post, and shows none if there is none.

`stillWaiting` says why a place can't be sent again yet: an earlier send of the post can still arrive there. Show it in place of the button, and ask again after a while. A place can be `UNCLEAR` the moment a post goes out anew, because an earlier version of it may be out there: `error` says so.

**Each decision names `seenAt`,** the `at` of its delivery as the person has it before them. If something has happened since, the answer is `CONFLICT`, and nothing was changed. `seenStatus` can name its `status` as well. All of them answer like `mastheadSend`, with the post's new `revision`, and pressed twice they count once. Offer "leave it out" wherever `canSkip` is true, also for a place that is on its way: that is so while publishing is off, and always for the blog.

`sendAgain`, once somebody has looked and it isn't there, or after it failed:

```graphql
mutation Retry($postId: OID!, $channelId: OID!, $seenAt: DateTime!) {
  mastheadRetryDelivery(
    postId: $postId
    channelId: $channelId
    seenAt: $seenAt
  ) {
    revision
    status
  }
}
```

`confirmSent`, once somebody has looked and it is there. `url` can be left out, unless other places wait for it (`needsLink`). For the blog it is never needed.

```graphql
mutation Confirm(
  $postId: OID!
  $channelId: OID!
  $seenAt: DateTime!
  $url: String
  $hasOpened: Boolean
) {
  mastheadConfirmDelivery(
    postId: $postId
    channelId: $channelId
    seenAt: $seenAt
    url: $url
    hasOpened: $hasOpened
  ) {
    revision
    status
  }
}
```

`saveLink`, for what a person has published by hand, or what gave no link back:

```graphql
mutation SaveLink(
  $postId: OID!
  $channelId: OID!
  $seenAt: DateTime!
  $url: String!
  $hasOpened: Boolean
) {
  mastheadSaveLink(
    postId: $postId
    channelId: $channelId
    seenAt: $seenAt
    url: $url
    hasOpened: $hasOpened
  ) {
    revision
    status
  }
}
```

`skip`. `status` can be `DRAFT` afterwards, if nothing of the post has gone out:

```graphql
mutation Skip($postId: OID!, $channelId: OID!, $seenAt: DateTime!) {
  mastheadSkipDelivery(
    postId: $postId
    channelId: $channelId
    seenAt: $seenAt
  ) {
    revision
    status
  }
}
```

| Code                  | What the page does                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LINK`, `LINK_NEEDED` | The refusal of the same name, at the field for the link                                                                                                                                                                                     |
| `LINK_UNSURE`         | The same, with the message. Once the person has opened the link in a private window, the same call goes again with `hasOpened: true`. It counts only for exactly this link, and only from somebody who was asked, so never send it at first |
| `ONLY_SKIP`           | The refusal of the same name: what it points to is gone                                                                                                                                                                                     |
| `PUBLISHING_OFF`      | The refusal of the same name. "It is there", "leave it out" and taking an article down work all the same                                                                                                                                    |
| `SENDING`             | `REFUSED` with the message: nobody can decide while it is on its way                                                                                                                                                                        |
| `STILL_WAITING`       | `REFUSED` with the message, for `sendAgain` only: an earlier send can still arrive. "It is there" and "leave it out" work                                                                                                                   |
| `OUT_ALREADY`         | `REFUSED` with the message, and asks for the copy                                                                                                                                                                                           |
| `CONFLICT`            | Shows the place again as it is now                                                                                                                                                                                                          |

### Taking an article down

`takeOffBlog` works for editors from the moment at which readers can see the article, also if its own site doesn't show it yet, and while publishing is off. If the blog's place never counted as sent, it is left out, and the post can be a draft again. If other places have the post, it stays there. Then look at `lastCall` of `mastheadSite`: a site of the publication's own may not have heard yet.

```graphql
mutation TakeOffBlog($postId: OID!) {
  mastheadTakeOffBlog(postId: $postId) {
    revision
    status
  }
}
```

An archived post stays on the blog, and the page says so where a post is archived.

### Posts that are held back

For admins, `mastheadHeld` lists the posts that don't go out although they are due, and why.

```graphql
query Held($driveId: String!) {
  mastheadHeld(driveId: $driveId) {
    postId
    reason
    since
    passes
  }
}
```

## Offline

What the server has said stays on the device: `PageCopy` with its `mark`, by person, publication and Switchboard, in IndexedDB (`editors/masthead/lib/live/kept-copy.ts`). It is written a few seconds after an answer, never holds a token or a key, and has a format number: another one is thrown away.

- **At the start** the page shows it at once, and asks the server at the same moment, with its `mark` as `since`.
- **`asOf` in `Ready`** is the server's time of its last answer, as long as there may be news: since the page was opened, since somebody came back to it or the computer woke up (if the last answer is older than ten seconds), and since the connection was lost. The next answer takes it away. `online` is another thing: it is false only if a question got no answer.
- **While `asOf` is there** nothing can be submitted, approved, moved or published, and the buttons say why. Other actions wait for the answer, or end in `OFFLINE`. Nothing is signed before. What an action names is what was on the screen, so a post that has changed meanwhile ends in `CONFLICT`. `mastheadPublishNow`, `mastheadSchedule`, `mastheadUnschedule`, `mastheadSwapSlots`, `mastheadTakeOffBlog` and `RESTORE` name no revision, so there the page compares the post's `revision` from before that answer with the one after it.
- **It goes** in the moment in which the person signs out, in Masthead, with Connect's own button or in another tab (`editors/masthead/lib/here.ts`), when the server says that they are no member, and after 30 days without a visit. At each start of Connect the copies of everybody who isn't signed in then are deleted, too.
- **What can stay until then:** if somebody signs out while Masthead's code isn't loaded, such as in a Connect without the package, or if the browser is closed in the same instant, the copy stays on the device until Connect starts there with Masthead the next time. The app shows it to nobody else, but whoever can look into the browser's storage can read it. On a shared computer, use a browser profile for each person.
- **Unsaved words** stay for seven days after a sign-out, for the same person only (`editors/masthead/lib/sign-out.ts`).
- Whoever was removed while they were offline can read their copy until they are online again.

**The newsroom and the drafts live as long as the tab and the sign-in,** not as long as Masthead is on the screen. Words that were typed right before leaving for another part of Connect still go out. If the tab is closed, they are on the device: the next start sends them, or tells of them on the desk if the post was approved or changed meanwhile.

## Errors

**If a call that asks a service gets no answer,** such as one for the list of AI models, the page waits longer before each repeat: 1, 2, 4, 8 and then 15 seconds. All others go again after a second, once the copy could be asked for. After a minute the page says that nobody knows.

Each error has a `code` in `extensions`, and a message for people that says what to do. `errorName` is the name of a declared error, such as `OwnWords`, for `refusalOf({ name })`. No message has a title or a text in it.

| Code                                                                                                                                                                        | What the page does                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `UNAUTHENTICATED`                                                                                                                                                           | `SIGNED_OUT`, and the snapshot leaves `ready`                                                                                            |
| `CONFLICT`                                                                                                                                                                  | See above                                                                                                                                |
| `CLOCK`                                                                                                                                                                     | Signs again, as above. If that ends in vain: `FAILED` with the message                                                                   |
| `RULES`                                                                                                                                                                     | Asks for the copy, and signs the review again with its `rules`, if the person may still review                                           |
| `PROBLEMS`                                                                                                                                                                  | `PROBLEMS` with `extensions.problems`. For `publishNow`: `REFUSED` with the first of them                                                |
| `FORBIDDEN`, `NOT_A_FOUNDER`                                                                                                                                                | `FORBIDDEN` with the message                                                                                                             |
| `NOT_A_MEMBER`, `POST_NOT_FOUND`                                                                                                                                            | Asks for the copy: it tells whether the person is out, or only the post is gone. Then `REFUSED`                                          |
| `SLOT_TAKEN`                                                                                                                                                                | `SLOT_TAKEN`. The page has the title of `extensions.postId`                                                                              |
| `REFUSED`                                                                                                                                                                   | `REFUSED`. With `extensions.postId`, the page names that post                                                                            |
| `INVALID`, `INVALID_ADDRESS`, `INVALID_FIELD`, `ADDRESS_NOT_USED`, `BLANK_NAME`, `FIELD_MISSING`, `UNKNOWN_FIELD`, `UNKNOWN_LANGUAGE`, `UNKNOWN_MODULE`, `UNKNOWN_TIMEZONE` | `INVALID` with the message                                                                                                               |
| `SLUG_USED_BEFORE`                                                                                                                                                          | Asks the person, and sends it again with `takeOver`: see above                                                                           |
| `SITE_ADDRESS`, `REFRESH_URL`                                                                                                                                               | The refusal of the same name, with the message, at the field that it names                                                               |
| `LINK`, `LINK_UNSURE`, `LINK_NEEDED`, `ONLY_SKIP`, `PUBLISHING_OFF`                                                                                                         | The refusal of the same name: see "A place that needs a decision"                                                                        |
| `OUT_ALREADY`, `IMAGE_NOT_FOUND`, `STILL_WAITING`                                                                                                                           | `REFUSED` with the message, and asks for the copy                                                                                        |
| `SLUG_TAKEN`                                                                                                                                                                | `INVALID` with the message                                                                                                               |
| `TOO_MUCH`                                                                                                                                                                  | `INVALID` with the message. `what` and `most` say of which limit in `lib/limits.ts`. After several texts at once, each is sent by itself |
| `NOT_NOW`, `BLOCKED`                                                                                                                                                        | Like `BUSY`: nothing has happened, and the same call can go again in a minute                                                            |
| `CHANGED`, `DELETED`                                                                                                                                                        | `REFUSED` with the message, and asks for the copy                                                                                        |
| `BUSY`                                                                                                                                                                      | `FAILED` with the message. Nothing has happened, and the same call can go again                                                          |
| `INCOMPLETE`                                                                                                                                                                | `FAILED` with the message. Something has happened: ask for the copy. The same call again finishes it                                     |
| `SENDING`, `NOT_CONNECTED`, `WORKFLOWS_OFF`, `NO_CONNECTION_NEEDED`, `NO_SIGN_IN_PAGE`, `NO_PUBLIC_ADDRESS`, `DRIVE_IN_USE`                                                 | `REFUSED` with the message                                                                                                               |
| `NOT_READY`                                                                                                                                                                 | Nothing has happened. Like no answer at all: `online` is false, and the same call goes again, for up to a minute. The page stays `ready` |
| `DRIVE_OPEN`, `DRIVE_LINKED`, `OTHER_MODE`, `NOT_SET_UP`, `NOT_PROTECTED`                                                                                                   | `FAILED` with the message. Nothing has happened. A page that is `ready` stays so                                                         |
| `BAD_ACTION`, `NOT_ALLOWED`, `SIGNATURE`, `INVALID_ORIGIN`, `BLANK_SETTING`, `DUPLICATE_SETTING`                                                                            | A mistake of the page's own. `FAILED` with the message, and to the console. After `SIGNATURE`, signing in again can help                 |
| `INTERNAL_SERVER_ERROR`                                                                                                                                                     | `FAILED`                                                                                                                                 |
| Any other, with `errorName`                                                                                                                                                 | `refusalOf({ name: errorName })`: a rule of the document                                                                                 |
| Those that begin with `AI_`                                                                                                                                                 | See `docs/ai-api.md`. `REFUSED` with the message                                                                                         |

No answer at all is `OFFLINE`, with `online` false at the same time. After a minute without one, an action ends in `FAILED`.

## Promises of every newsroom

| Promise                                                        | Kept by                                                                                                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An answer comes only after the snapshot holds the change       | `mastheadRoom`, asked once more after each change                                                                                                      |
| Once `ready`, it stays so through every passing failure        | The page: see "If a question fails". Nobody who is a member is ever told that they aren't, also not while their role changes or the Switchboard starts |
| Every action ends within a minute or so                        | `BUSY` after a minute; the page's own limit                                                                                                            |
| Refusals read as `refusalOf` has them                          | The table of errors                                                                                                                                    |
| `OFFLINE` only while `online` is false                         | The page                                                                                                                                               |
| `SIGNED_OUT` only if the snapshot leaves `ready`               | `UNAUTHENTICATED`                                                                                                                                      |
| `revision` never goes back, nor in the `newer` of a `CONFLICT` | `mastheadRoom`, asked one at a time, for both                                                                                                          |
| A text is stored exactly as it was sent                        | `mastheadSend`                                                                                                                                         |
| What is wrong with one text is refused with that text          | `mastheadSend`, one call for each text                                                                                                                 |
| `authors` covers the whole history                             | `authors` in `mastheadRoom`                                                                                                                            |
| Nobody takes back an approval that wasn't on their screen      | `seenReviews`                                                                                                                                          |

**What costs money** takes a `request` and has more time than the rest: 200 seconds for a text, 240 for images, 120 until a video has begun. The page sends the same call again by itself, with the same `request` and the same words, as long as there is time. Then it ends in `UNHEARD`, and the next press sends the very same call once more. What depends on the moment, such as the titles for ideas or the price of a prompt, is worked out for the first try only: another input with the same `request` is `AI_REQUEST_REUSED`. After any other error a new try has a new `request`, since the server keeps errors, too. Whoever stops waiting gets `CANCELLED` at once, and the server goes on.

## `Snapshot`

| State            | Served by                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `loading`        | The page, until the first answer                                                                                       |
| `signed-out`     | Connect                                                                                                                |
| `not-ready`      | `mastheadFeatures`: `ready`, `missing`. Only before the first copy                                                     |
| `no-publication` | `mastheadMe` without a drive: `mayCreate`, `reason`. Then `mastheadCreatePublication`, with one `origin` for all tries |
| `not-a-member`   | `mastheadMe`: `reason`. The address is the person's own                                                                |
| `failed`         | The page, only before the first copy                                                                                   |
| `ready`          | `mastheadRoom`                                                                                                         |

| Field of `Ready`      | From `mastheadRoom`                                                                                                                                                                                                                                                                                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publication`         | `publication.id`, `publication.state`. Settings of a channel that only admins need are missing for others                                                                                                                                                                                                                                                                     |
| `posts`               | `posts`, as they are: each has the fields of a `PostDoc`, `outside` and `mayBeOut` included                                                                                                                                                                                                                                                                                   |
| `me`                  | `me`                                                                                                                                                                                                                                                                                                                                                                          |
| `rules`               | `publication.rules`                                                                                                                                                                                                                                                                                                                                                           |
| `offset`, `syncTime`  | `time`                                                                                                                                                                                                                                                                                                                                                                        |
| `online`              | False after a question that this API didn't answer, or answered with `NOT_READY`: see "If a question fails". True again with the next answer                                                                                                                                                                                                                                  |
| `modules`             | Not from the API: `modules` in `integrations/registry.ts`                                                                                                                                                                                                                                                                                                                     |
| `hasAi`               | `around.ai.key !== null`                                                                                                                                                                                                                                                                                                                                                      |
| `ai`                  | `around.ai`. `uses` has `text`, `image` and `video`, each only if it isn't null. Right after a start it can say for a moment that it is looking. Models and privacy are what the last list said, so a page that is open asks nobody outside. The lists are loaded when somebody uses AI, or by `mastheadAiModels`, so call that only once an admin opens the choice of models |
| `workflowsMissing`    | `around.workflowsMissing`                                                                                                                                                                                                                                                                                                                                                     |
| `workflowsNearby`     | `around.workflowsNearby`: true wherever the workflow engine runs, since everybody who can sign in may create documents there. False if whoever runs the Switchboard has set `MASTHEAD_TEAM_ONLY=true`: then don't warn                                                                                                                                                        |
| `rolesByMastheadOnly` | `around.rolesByMastheadOnly`: true where the Switchboard's reactor doesn't enforce policies                                                                                                                                                                                                                                                                                   |
| `driveAddress`        | `around.driveAddress`                                                                                                                                                                                                                                                                                                                                                         |
| `blogAddress`         | `around.blogAddress`. With a site of the publication's own it has `{slug}` in it: cut that off to show it                                                                                                                                                                                                                                                                     |
| `warning`             | `around.warning`, for admins: who else can change the drive, and which posts a change of the slots has left behind                                                                                                                                                                                                                                                            |
| `older`               | `from`, and the argument `from`                                                                                                                                                                                                                                                                                                                                               |
| `loadMedia`           | See "Files"                                                                                                                                                                                                                                                                                                                                                                   |
| `loadCopy`            | `mastheadOutsideImage`: see "Images from other servers"                                                                                                                                                                                                                                                                                                                       |
| `here`, `lookAt`      | `here`, `mastheadLookAt`                                                                                                                                                                                                                                                                                                                                                      |

## Actions

`send X` is `mastheadSend` with that action, signed by the person. What an action ends in comes from the answer, or from the copy after it.

| Action                                                              | Served by                                                                                                                                |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `createPost`                                                        | `mastheadCreatePost`. `madeOn` is its `contentRevision`                                                                                  |
| `editPost`                                                          | send `EDIT_CONTENT`                                                                                                                      |
| `setDestinations`, `editDestination`, `removeDestination`           | send `SET_DESTINATIONS`, `EDIT_DESTINATION`, `REMOVE_DESTINATION`                                                                        |
| `editBrief`                                                         | send `EDIT_BRIEF`                                                                                                                        |
| `addMedia`                                                          | See "Files", then send `ADD_MEDIA`                                                                                                       |
| `describeMedia`, `removeMedia`, `setCover`                          | send `UPDATE_MEDIA`, `REMOVE_MEDIA`, `SET_COVER`                                                                                         |
| `submit`, `withdraw`, `archive`, `restore`                          | send `SUBMIT`, `WITHDRAW`, `ARCHIVE`, `RESTORE`. The page compares `status` in `SeenStep` itself                                         |
| `resubmit`                                                          | send `WITHDRAW` and `SUBMIT` in one call                                                                                                 |
| `comment`, `removeComment`                                          | send `ADD_COMMENT`; `REMOVE_COMMENT` for editors, `REMOVE_OWN_COMMENT` for authors                                                       |
| `approve`, `requestChanges`                                         | send `REVIEW`. "approved" if `status` in the answer is `APPROVED`                                                                        |
| `approveDestination`, `requestDestinationChanges`                   | send `REVIEW_DESTINATION`. "approved" if the place's delivery in the copy is `approved`                                                  |
| `schedule`, `unschedule`, `swapSlots`, `publishNow`                 | `mastheadSchedule`, `mastheadUnschedule`, `mastheadSwapSlots`, `mastheadPublishNow`                                                      |
| `copyAgain`                                                         | `mastheadCopyImage`: see "Images from other servers"                                                                                     |
| `confirmSent`, `saveLink`                                           | `mastheadConfirmDelivery`, `mastheadSaveLink`: see "A place that needs a decision"                                                       |
| `sendAgain`, `skip`                                                 | `mastheadRetryDelivery`, `mastheadSkipDelivery`: the same place                                                                          |
| `takeOffBlog`                                                       | `mastheadTakeOffBlog`: see "Taking an article down"                                                                                      |
| `changeRefused`                                                     | send `REOPEN_DESTINATION`                                                                                                                |
| `replan`                                                            | `mastheadReplan`                                                                                                                         |
| `updateSettings`, `setReviewRules`, `setAiSettings`                 | `mastheadUpdateSettings`, `mastheadSetReviewRules`, `mastheadSetAiSettings`                                                              |
| `saveSlot`, `removeSlot`, `savePreset`, `removePreset`              | `mastheadSaveSlot`, `mastheadRemoveSlot`, `mastheadSavePreset`, `mastheadRemovePreset`                                                   |
| `addChannel`, `renameChannel`, `setChannelEnabled`, `removeChannel` | `mastheadAddChannel`, `mastheadRenameChannel`, `mastheadSetChannelEnabled`, `mastheadRemoveChannel`                                      |
| `channelUse`                                                        | `mastheadChannelUse`                                                                                                                     |
| `connectForm`, `connectChannel`, `signInToChannel`                  | `mastheadConnectForm`, `mastheadConnect`, `mastheadStartSignIn`                                                                          |
| `testChannel`, `disconnectChannel`                                  | `mastheadCheckChannel`, `mastheadDisconnect`                                                                                             |
| `addMember`, `setMemberRole`, `renameMember`, `removeMember`        | `mastheadAddMember`, `mastheadSetMemberRole`, `mastheadRenameMember`, `mastheadRemoveMember`                                             |
| `knownPlaces`                                                       | `mastheadDeliveries`: see "A place that needs a decision"                                                                                |
| `publishing`                                                        | `mastheadFeatures`, and `mastheadHeld` for admins. Asked every minute. Publishing that is off stands above every screen                  |
| `site`, `setSite`                                                   | `mastheadSite`, `mastheadSetSite`. The same addresses once more are a test: the site is opened, and called                               |
| `findIdeas`                                                         | `mastheadAiIdeas`, with the slot and the person's words in `theme`, and as `recentTitles` up to 100 titles of the copy, the newest first |
| `writeDraft`, `rewrite`, `writeTeasers`, `checkText`                | `mastheadAiDraft`, `mastheadAiRewrite`, `mastheadAiTeasers`, `mastheadAiCheck`                                                           |
| `writeImagePrompt`                                                  | `mastheadAiPlanImagePrompt`, and at its `maxUsd` `mastheadAiImagePrompt`                                                                 |
| `aiChoices`                                                         | `mastheadAi`. Only once somebody opens the images or videos of the AI                                                                    |
| `priceImages`, `makeImages`                                         | `mastheadAiPlanImages`, `mastheadAiImages`                                                                                               |
| `priceVideo`, `makeVideo`, `videosOf`                               | `mastheadAiPlanVideo`, `mastheadAiVideo`, `mastheadAiVideos`                                                                             |
| `loadMade`                                                          | `mastheadAiFile`, part by part, one file after the other                                                                                 |
| `addMade`                                                           | send `ADD_MEDIA` with the file's `ref` and `aiGenerated: true`. The page measures a video first                                          |
| `keptAnswer`                                                        | `mastheadAiAnswer`                                                                                                                       |
| `aiModels`                                                          | `mastheadAiModels`. `usualId` is the one with `isDefault`, `mayKeep` is `providerMayKeep`                                                |
| `aiSpending`, `correctVideo`                                        | `mastheadAiBudget`; `mastheadAiCorrect` with the video's `reservationId`, and then the budget again                                      |
| `saveAiKey`, `removeAiKey`                                          | `mastheadAiSetKey`, `mastheadAiRemoveKey`                                                                                                |
