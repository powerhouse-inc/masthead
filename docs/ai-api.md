# The AI calls of the API

All are on the Switchboard's GraphQL API and need a signed-in member. Everything is a suggestion: **no call writes into a post**. Applying one is an ordinary edit by the person.

Every `mastheadAi…` call takes `driveId: String!`. Those marked **paid** also take `request: String!`. The tables below list the other arguments with their exact types: a variable declared with another type, such as `String!` for an `OID!`, fails validation.

## Showing what AI wrote

Everything that AI wrote is untrusted: titles, texts, excerpts, tags, ideas, remarks, teasers, prompts, `notes`, `problem`. It may contain HTML, `javascript:` links or direction marks, exactly as the model sent it.

- Show it as **plain text** (as text content, never as `innerHTML`), or
- as Markdown only through `renderMarkdown(text).html` of `lib/markdown.ts`, which escapes HTML and makes no `javascript:` or `data:` link.
- Make nothing clickable yourself. Links are offered only as the list `newLinks`, shown as text for the person to check before Apply, and by that renderer. `newLinks` doesn't list `javascript:` addresses; the renderer leaves those as text.
- The renderer loads images with `https:` addresses. Show a suggestion as plain text until the person has seen its `newLinks`.

## Request ids

A paid call's `request` is 16 to 200 letters, digits, `-` or `_`, random, one for each new call (`crypto.randomUUID()`). Sending the same one again gives the first answer, or the first error, and costs nothing. So after a lost answer, or a closed page, keep the id and either send the call again unchanged or ask `mastheadAiAnswer`. A new attempt needs a new id. Only after `AI_TOO_MANY_AT_ONCE` can the same one be sent again, since nothing was started.

## Who may call what

| Role                  | Calls                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| Every member          | `mastheadAi`, `mastheadAiAnswer`                                                      |
| Author, editor, admin | the text calls, `…PlanImagePrompt`, `…ImagePrompt`, `…PlanImages`, `…Images`, `…File` |
| Editor, admin         | `…PlanVideo`, `…Video`, `…Videos`                                                     |
| Admin                 | `…Models`, `…Budget`, `…Correct`, `…SetKey`, `…RemoveKey`                             |

## Is AI there

`mastheadFeatures { ai aiMissing }` (query): whether the Switchboard has a key of its own, and what its operator can still set. No sign-in, no `driveId`.

| Call         | Arguments | Answer                                                                                                                |
| ------------ | --------- | --------------------------------------------------------------------------------------------------------------------- |
| `mastheadAi` | none      | query: `{ available key ownKeySet canSaveOwnKey missing videosLostOnNewKey videosLostOnKeyRemoval text image video }` |

- **Ask it only when the person does something with AI,** since it can have the lists of models loaded from the service. A page that is only open has what it needs in `around.ai` of `mastheadRoom`. Its `problem` comes from the last list that somebody has loaded, for at most a day. It is only to be shown: never switch AI off because of it, since using AI looks anew.
- `key`: `OWN`, `SERVER` or null. `missing`: sentences to show.
- `text`, `image`, `video`: `{ model privacy privacySource providerMayKeep problem aspectRatios resolutions seconds audioChoice takesImage }`, or null if the role may not use that kind. Show `privacy` where the person uses AI. With `problem`, the model can't be used and the choices are null.
- **Offer only what the model has.** `aspectRatios` (such as `"16:9"`) and `resolutions` (such as `"720p"`, `"1K"`) are what `shape` and `resolution` may be; an empty list means there is no choice, so send none. `seconds` (video only) are the lengths. `audioChoice` (video only): whether sound can be switched off. `takesImage`: whether it can start from an image. For text all five are null.
- `videosLostOnNewKey`, `videosLostOnKeyRemoval` (admins, else null): how many videos being made would be given up by saving a key other than the one in use, or by removing the own key.

## Text (all mutations, all paid)

| Call                | Arguments                                                                                             | Answer                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `mastheadAiIdeas`   | `theme: String!`, `recentTitles: [String!]!`, `count: Int!`                                           | mutation: `{ ideas { title brief newLinks } notes }`                                         |
| `mastheadAiDraft`   | `brief: String!`                                                                                      | mutation: `{ title text excerpt tags gaps newLinks notes }`                                  |
| `mastheadAiRewrite` | `text: String!`, `selection: String`, `instruction: String!`                                          | mutation: `{ text gaps newLinks notes }`: `text` takes the place of the selection, or of all |
| `mastheadAiTeasers` | `title: String!`, `excerpt: String!`, `text: String!`, `channelIds: [String!]!`, `withMedia: Boolean` | mutation: `{ teasers { channelId text gaps newLinks } notes }`. A channel may be missing     |
| `mastheadAiCheck`   | `title: String!`, `excerpt: String!`, `text: String!`                                                 | mutation: `{ remarks { quote remark } notes }`                                               |

The text is the page's, saved or not. Name, tagline, language and style guide come from the publication. Show `notes`, `gaps` and `newLinks` beside Apply.

```graphql
mutation Draft($driveId: String!, $request: String!, $brief: String!) {
  mastheadAiDraft(driveId: $driveId, request: $request, brief: $brief) {
    title
    text
    excerpt
    tags
    gaps
    newLinks
    notes
  }
}
```

With `{ "driveId": "…", "request": "1f6c0a52-7d0e-4a53-9a3b-2f6f0c2f9b11", "brief": "Why the gulls are back" }`. On Apply, the page writes `title`, `text`, `excerpt` and `tags` into the post as the person's edit.

## Images

First the prompt, which the person writes or has drafted and can edit; then the images.

| Call                        | Arguments                                                                                                                                                 | Answer                                                                                |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `mastheadAiPlanImagePrompt` | `title: String!`, `excerpt: String!`, `text: String!`                                                                                                     | query, free: a plan; `characters` says how much of the text goes in                   |
| `mastheadAiImagePrompt`     | `title: String!`, `excerpt: String!`, `text: String!`, `acceptedMaxUsd: Float!`                                                                           | mutation, paid as a text call: `{ prompt notes }`                                     |
| `mastheadAiPlanImages`      | `count: Int!`, `shape: String`, `channelId: OID`, `resolution: String`, `withImage: Boolean`                                                              | query, free: a plan                                                                   |
| `mastheadAiImages`          | `count: Int!`, `prompt: String!`, `acceptedMaxUsd: Float!`, `shape: String`, `channelId: OID`, `resolution: String`, `fromRef: String`, `fromPostId: OID` | mutation, paid: `{ images { ref mimeType bytes width height } prompt problem notes }` |

- Only the first 6,000 characters of the post's text go into the prompt.
- A **plan** is `{ model maxUsd usualUsd limitUsd leftUsd serverLimitReached fits characters aspectRatio resolution seconds audio note keyNote }`. `maxUsd` is the most the call can cost; `usualUsd` may be null. `fits` says whether this call would be let through now, by the publication's budget and, on the server's key, by the Switchboard's: disable the button if not. Another call can still be first. Show money rounded **up** to the cent.
- `acceptedMaxUsd` is the plan's `maxUsd` as it was shown, or more (send the exact number, not the rounded one). If the price has grown since, for example because an admin chose another model, the call is refused with `AI_PRICE_NOT_ACCEPTED`: ask for the plan again.
- `channelId` takes the shape that the channel needs; `shape` names one. Send one or none.
- `fromRef` is an image to start from: one's own, or one of the post `fromPostId`.
- `problem` says why there are fewer images than asked for.

```graphql
query PlanPrompt(
  $driveId: String!
  $title: String!
  $excerpt: String!
  $text: String!
) {
  mastheadAiPlanImagePrompt(
    driveId: $driveId
    title: $title
    excerpt: $excerpt
    text: $text
  ) {
    maxUsd
    usualUsd
    fits
    characters
  }
}
```

```graphql
mutation Prompt(
  $driveId: String!
  $request: String!
  $title: String!
  $excerpt: String!
  $text: String!
  $acceptedMaxUsd: Float!
) {
  mastheadAiImagePrompt(
    driveId: $driveId
    request: $request
    title: $title
    excerpt: $excerpt
    text: $text
    acceptedMaxUsd: $acceptedMaxUsd
  ) {
    prompt
    notes
  }
}
```

```graphql
query PlanImages($driveId: String!, $count: Int!, $channelId: OID) {
  mastheadAiPlanImages(
    driveId: $driveId
    count: $count
    channelId: $channelId
  ) {
    maxUsd
    usualUsd
    fits
    leftUsd
    note
  }
}
```

```graphql
mutation Images(
  $driveId: String!
  $request: String!
  $prompt: String!
  $acceptedMaxUsd: Float!
  $channelId: OID
) {
  mastheadAiImages(
    driveId: $driveId
    request: $request
    count: 2
    prompt: $prompt
    acceptedMaxUsd: $acceptedMaxUsd
    channelId: $channelId
  ) {
    images {
      ref
      mimeType
      bytes
      width
      height
    }
    problem
    notes
  }
}
```

## Videos

| Call                  | Arguments                                                                                                                                                                        | Answer                                                     |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `mastheadAiPlanVideo` | `seconds: Int!`, `shape: String`, `channelId: OID`, `resolution: String`, `audio: Boolean`, `withImage: Boolean`                                                                 | query, free: a plan, with `seconds`, `audio` and `keyNote` |
| `mastheadAiVideo`     | `postId: OID!`, `prompt: String!`, `seconds: Int!`, `shape: String`, `channelId: OID`, `resolution: String`, `audio: Boolean`, `firstFrameRef: String`, `acceptedMaxUsd: Float!` | mutation, paid: a video                                    |
| `mastheadAiVideos`    | `postId: OID!`                                                                                                                                                                   | query: the caller's own videos of the post, newest first   |

- **Always ask the person before a video.** The person writes the prompt; there is no drafting of one.
- `firstFrameRef`: one's own image, or one of this post's.
- A video is `{ id postId state message file { ref mimeType bytes seconds } createdAt }`. `state`: `RUNNING`, `READY`, `FAILED` or `UNCLEAR`; `message` says more. Ask `mastheadAiVideos` every 15 seconds while one is `RUNNING`.
- For each person and publication, a video keeps the next one waiting for up to **an hour** (`AI_VIDEO_RUNNING`, with `extensions.postId`: where that video is). After that a new one can be started, and the list may show two running ones. The old one still counts against the budget.

```graphql
mutation Video(
  $driveId: String!
  $request: String!
  $postId: OID!
  $prompt: String!
  $seconds: Int!
  $acceptedMaxUsd: Float!
) {
  mastheadAiVideo(
    driveId: $driveId
    request: $request
    postId: $postId
    prompt: $prompt
    seconds: $seconds
    acceptedMaxUsd: $acceptedMaxUsd
  ) {
    id
    state
    message
  }
}
```

```graphql
query Videos($driveId: String!, $postId: OID!) {
  mastheadAiVideos(driveId: $driveId, postId: $postId) {
    id
    state
    message
    file {
      ref
      mimeType
      bytes
      seconds
    }
  }
}
```

## Looking at a file

A new image or video is in no post, so the Switchboard's attachment routes show it to nobody. `mastheadAiFile` gives it to whoever asked for it, and to nobody else.

| Call             | Arguments                      | Answer                                      |
| ---------------- | ------------------------------ | ------------------------------------------- |
| `mastheadAiFile` | `ref: String!`, `offset: Int!` | query: `{ mimeType size offset data next }` |

`data` is base64, at most 8 MB of the file. Ask again with `offset: next` until `next` is null, one part after the other, join the bytes, and show them with `URL.createObjectURL`. One request may ask for at most 3 parts, and a person may load 3 at once.

```graphql
query File($driveId: String!, $ref: String!, $offset: Int!) {
  mastheadAiFile(driveId: $driveId, ref: $ref, offset: $offset) {
    mimeType
    size
    data
    next
  }
}
```

To use it, send `ADD_MEDIA` with `ref`, `mimeType`, `bytes`, `width`, `height` and `aiGenerated: true`. From then on the attachment routes serve it as any other. Alt text is still to be written; a video's size and real length are for the app to measure.

## Coming back for an answer

| Call               | Arguments          | Answer                                                                                          |
| ------------------ | ------------------ | ----------------------------------------------------------------------------------------------- |
| `mastheadAiAnswer` | none but `request` | query: `{ state action code error ideas draft rewrite teasers check imagePrompt images video }` |

For the caller's own requests. `state`: `RUNNING`, `DONE` (the field named by `action` is filled), `FAILED` (`code`, `error`) or `UNKNOWN`. Answers are kept for a day.

## For admins

| Call                  | Arguments                                  | Answer                                                                                                                                                                                                |
| --------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mastheadAiModels`    | `kind: MastheadAiKind!`                    | query: `[{ id name maxUsd priceFor privacy privacySource providerMayKeep isDefault isChosen }]`, those that keep nothing first. `kind`: `TEXT`, `IMAGE`, `VIDEO`. Choose with `mastheadSetAiSettings` |
| `mastheadAiBudget`    | none                                       | query: `{ month usedUsd reservedUsd limitUsd leftUsd serverLimitReached failedVideos { reservationId postId countedUsd correctedUsd createdAt } }`. The month is UTC                                  |
| `mastheadAiCorrect`   | `reservationId: OID!`, `actualUsd: Float!` | mutation: what a failed video really cost. `true`                                                                                                                                                     |
| `mastheadAiSetKey`    | `key: String!`                             | mutation: the publication's own OpenRouter key: tried once at no cost, stored encrypted, never given back. `true`                                                                                     |
| `mastheadAiRemoveKey` | none                                       | mutation: removes it. `true`                                                                                                                                                                          |

**Before saving or removing a key**, ask `mastheadAi` and, if `videosLostOnNewKey` or `videosLostOnKeyRemoval` is above 0, say so: "N videos that are being made can't be fetched after this. They still count toward the budget." Those videos become `UNCLEAR`. Saving the own key that is in use again loses none.

## Limits

| What                                                | Most                                                        |
| --------------------------------------------------- | ----------------------------------------------------------- |
| title / excerpt / post text                         | 300 / 2,000 / 100,000 characters                            |
| brief / theme / instruction                         | 10,000 / 2,000 / 2,000 characters                           |
| rewrite: the selection, or the text without one     | 20,000 characters                                           |
| ideas: `count`; `recentTitles`                      | 1 to 10; 100 titles of 300 characters                       |
| teasers: `channelIds`                               | 1 to 25                                                     |
| post text that goes into an image's prompt          | the first 6,000 characters                                  |
| `prompt` of an image or video                       | 4,000 characters                                            |
| images in one call                                  | 1 to 4                                                      |
| an image to start from (`fromRef`, `firstFrameRef`) | 8 MB, PNG, JPEG or WebP                                     |
| a video file                                        | 100 MB                                                      |
| text calls, image prompts included                  | 40 an hour for each person                                  |
| image calls at once                                 | 3 for each person, 8 for the Switchboard                    |
| file parts at once                                  | 3 for each person, 12 for the Switchboard, 3 in one request |
| videos                                              | one for each person and publication, for up to an hour      |

## Errors

Each has `extensions.code` and a message that says what to do. Show the message as plain text.

| Code                                                                                                   | Meaning                                                   |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_A_MEMBER`, `NOT_READY` and the drive's codes                      | as everywhere                                             |
| `AI_NO_KEY`, `AI_KEY_REFUSED`, `AI_NO_CREDIT`                                                          | no key, a key that isn't taken, an account without credit |
| `AI_NO_MASTER_KEY`, `AI_KEY_UNREADABLE`, `AI_OWN_KEY_UNUSED`                                           | the publication's own key                                 |
| `AI_BUDGET`                                                                                            | the budget doesn't cover it; the message says whose       |
| `AI_TOO_MANY`                                                                                          | 40 text calls in an hour                                  |
| `AI_TOO_MANY_AT_ONCE`                                                                                  | wait until an image or file is done, then send it again   |
| `AI_PRICE_NOT_ACCEPTED`                                                                                | `acceptedMaxUsd` is below the highest price: plan again   |
| `AI_VIDEO_RUNNING`                                                                                     | wait; `extensions.postId` is where it is                  |
| `AI_MODEL_GONE`, `AI_MODEL_TOO_DEAR`, `AI_NO_LIST`                                                     | the model                                                 |
| `AI_BUSY`, `AI_UNREACHABLE`, `AI_UNCLEAR`                                                              | the service; `UNCLEAR` may have been charged              |
| `AI_REFUSED`                                                                                           | refused for its content                                   |
| `AI_TOO_LONG`, `AI_BAD_INPUT`, `AI_NOT_TAKEN`, `AI_BAD_ADDRESS`, `CHANNEL_NOT_FOUND`, `POST_NOT_FOUND` | what was sent, or a setting                               |
| `AI_UNREADABLE`, `AI_CUT_OFF`, `AI_NO_IMAGE`, `AI_NOT_SAVED`                                           | paid for, but nothing usable                              |
| `AI_REQUEST_REUSED`, `AI_LOST`, `AI_ANSWER_GONE`                                                       | start again with a new `request`                          |
| `AI_FILE_NOT_FOUND`, `AI_FILE_UNAVAILABLE`, `AI_NOT_READY`                                             | files, or AI can't start                                  |
| `INTERNAL_SERVER_ERROR`                                                                                | try again                                                 |
