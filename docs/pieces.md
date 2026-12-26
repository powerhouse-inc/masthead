# Writing a piece

A piece sends posts to one platform. The workflow engine runs its one action, `publish`, once per post and channel. Two mistakes matter more than all others:

- **Posting twice.**
- **Saying "refused" when the post is online.** A person would then send it again.

So before you write code, find in the platform's official docs **the one request that puts the post online**. Everything before it is preparation. Everything after it can no longer say that nothing was posted.

`pieces/webhook` is the shortest example. `pieces/mastodon` has uploads, waiting and a connection check.

## Steps

1. Generate the piece and its action:

   ```bash
   pnpm exec ph-cli generate piece <id> --id @froid1911/piece-masthead-<id> --auth custom --skip-install
   pnpm exec ph-cli generate piece-action publish --piece <id> --skip-install
   ```

2. In `lib/auth.ts`, ask for what a person enters once: the credentials, and the chat, page or list to post to. Extra settings are optional and have a default. Describe step by step where each value is found, for someone who has never seen the platform's developer pages. Anything that lets others post, such as a webhook's address, is a `PieceAuth.SecretText`. Read a typed address with `typedAddress`, which insists on `https://`: without it, a secret address isn't recognized and could be shown. For the server of a public platform, use `serverAddress`, which adds it. Call a connection with a secret address by `nameOfHost`. Add `...connectionChecks({ props, check, account })`; `check` posts nothing.
3. Replace the generated action:

   ```ts
   export const examplePublishAction = publishAction({
     auth: exampleAuth,
     timeoutSeconds: 120, // more than all requests below may take together
     async publish({ auth, input }) {
       const files = await Promise.all(
         input.media.map((item) => fetchMedia(item, IMAGE)),
       );
       const ids = await Promise.all(
         files.map((file, index) => upload(auth, file, input.media[index].alt)),
       );

       // The one request that puts the post online.
       const answer = await request({ method: "POST", url, headers, json });
       checkAnswer(answer, EXAMPLE);

       return afterPosting(() => read(answer)); // { id, url }
     },
   });
   ```

4. Add `integrations/<id>/module.ts` with `delivery: ourPiece("<id>")`, and list it in `integrations/registry.ts`. Put limits that the piece needs too into `integrations/<id>/limits.ts`. Beside each limit, link the official page it comes from and the day you read it. What the piece or the platform refuses, cuts or ignores of a title, summary or tags goes into the module too (`title`, `excerpt`, `tags`), so that people hear it before the review. Nothing in `integrations/` imports from `pieces/`.
5. In `<id>.test.ts`, call `testsOfPublishing` and `testsOfConnection` from `pieces/shared/testing.ts`. They play every failure, count the posting requests and look for leaks. Then test what is special: the exact requests, waiting, the platform's own refusals. No test contacts the real platform.
6. Show people what the piece sends. What it makes of a post before it sends it, such as an email's HTML or a card, goes into `lib/sent/`, where the piece and the preview both take it from. It is pure and runs in the browser. Say in `lib/sent/article.ts` or `marks.ts` what the place shows of the post. Then add the platform to `pieces/shared/platforms-testing.ts` and to `editors/masthead/dev/as-sent.ts`: a test sends random posts through the piece and compares them with the preview.
7. Run `pnpm tsc`, `pnpm lint`, `pnpm test` and `pnpm build`.

## What must arrive

- **The alt text** of every image and video, `input.media[index].alt`. People approved it, and some can't see the picture.
- **The canonical address**, `input.canonicalUrl`, wherever the platform has a field for the original. Without it, a copy competes with the original in search engines.
- **The link** to the main post. In `input.text` it is filled in already. If the platform has a field for a link, use `input.link`.

If a platform can't take one of the first two, `testsOfPublishing` wants the reason in `sendsAlt` or `sendsCanonical`, in place of `true`.

## What you may claim

| What happened                                                                                        | What the piece throws                              |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 400, 403, 404, 413, 422, a 301, 307 or 308, a file that can't be used, nobody listens at the address | `PostRefused`                                      |
| 429                                                                                                  | `RateLimited`, which ends with `retry after <n> s` |
| 401                                                                                                  | `SignInExpired`                                    |
| A timeout, a dropped connection, a 5xx, a 302 or 303, an answer that can't be read                   | anything else, which means "unclear"               |
| Any failure after the post was accepted                                                              | anything else; `afterPosting` sees to it           |

`checkAnswer` does this by status. Tell it in `reason` where the platform's own words stand, and in `retryAfter` if the time isn't in `Retry-After`. Watch for:

- **A "no" that comes with a 200**, as in GraphQL or Slack. Throw `PostRefused` yourself, between `checkAnswer` and `afterPosting`.
- **A "no" although the post may be online**, such as "you already posted this". Name it in `mayBeOnline`.
- **A 302 or 303** is unclear, because many servers answer that way once they took a form.

When in doubt, throw `Unclear`. That costs a person one look at the channel.

**If the platform can tell what became of an earlier try**, by a draft or a mark with the delivery id, ask it in `lookUp`, beside `publish`. It runs before anything can be refused. Return what is `published`, or what is `unfinished`; `publish` then gets that and goes on with it. If nothing is there, it can hand over the `session` it opened. While it isn't known what an earlier try did, no failure says "refused". Masthead sets `repeat` when an earlier try with the same delivery id may have gone out.

**Keep the platform's words apart from yours:** `new PostRefused("Slack refused this.", itsWords)`. People see them only if they share no three words in a row with the post, because platforms like to quote what they were sent. For Korean and other text with telling words, two are enough, and a text of one or two words hides every reason.

## What is done for you

- **`request`** sends once, follows no redirect and has a deadline. Don't use `fetch`, which sends a POST again after a 421, nor the framework's HTTP client, which switches certificate checks off. A platform's own SDK often retries by itself, so don't use one either.
- **`fetchMedia`** checks size and real type. Load all files before the first request to the platform.
- **`publishAction`** keeps credentials and the post out of every message. It passes on a live address only if it is https, on a public name and without a credential in it, such as the webhook's own address; otherwise the address is `null`, and a person is asked for the link. Don't log anything.
- If the platform knows an idempotency key, send `input.deliveryId` as that key.

## Masthead's seal

Whoever may read a workflow may start it, and anyone signed in can build a workflow of their own that names a channel's connection. They never see its secrets, and the connection runs only with the piece it belongs to, so they can't make it post somewhere else. But they could ask it to post something nobody approved. The seal stops that, and `publishAction` checks it for you, so a piece needs to do nothing.

- When Masthead connects a channel, it gives the connection a key of its own, `mastheadSeal`, and keeps a copy to sign with. Every send carries a seal over the whole post — its id, role, text, links, media and the rest — and the time it was made.
- `publishAction` sends no post whose seal is missing, wrong or older than a run may wait in the engine: `NotApproved`, before anybody is contacted. That is no refusal by the platform, so Masthead takes it for "not sent", or for unclear if an earlier try may have gone out. The reason says that Masthead hasn't approved it, and never names the key.
- The seal covers every field of a post and of its files. A new field that isn't in `pieces/shared/seal.ts` fails the type check, and `publishAction` passes on no other.
- A connection without such a key, which somebody built for a workflow of their own, has no seal and posts as before.
- The key never appears in a document, an answer, a label, a log line, an error or a run's input. It reaches the piece only as a secret of its connection, like any other.

So the seal is a reason to keep a channel's piece ours: a ready-made piece wouldn't check it, and its connection could be used to post unapproved.

## Trying it

`pnpm build` writes the bundles to `dist/node/pieces/`, and `pnpm vetra` offers them in Workflow Studio. **Test step** sends nothing there and shows an example. Running a workflow posts for real. The engine refuses private addresses. To load media from your own computer, start with `PH_WORKFLOWS_EGRESS_ALLOW_ADDRESSES=127.0.0.1,::1`.
