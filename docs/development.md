# Developing Masthead

## For real, without accounts

```bash
pnpm local
```

This builds Masthead and starts all it needs on this computer: a Switchboard with all permissions on, a built Connect, and a stand-in for Renown with three people, Ada, Eli and Bo. It prints the address, and Ctrl+C stops everything. Nothing can reach it from outside, and it asks nobody there. Only its own page can sign somebody in: scripts press the button there.

1. Open the address, open the drive **Masthead**, and sign in as Ada. She is the one who may create a publication.
2. In the settings, under **Members**, add Eli and Bo by the addresses that `pnpm local` has printed. Copy the address of the publication there, too.
3. For Bo, open Connect in another browser profile, sign in, and add the publication's drive by its address. `http://localhost:6790/?driveUrl=<address>` does that as well.

What it keeps is in `.ph/local/`, with the logs. Delete that folder to begin afresh, and Connect's data in the browser with it. Do that also if something fails after an update: until the first release, tables can change without a way over. After a change of the code, start it again: it builds only if something has changed. `MASTHEAD_LOCAL_PORT` moves its three ports, which begin at 6790. Teasers of articles need a public https address, which `localhost` isn't: with `MASTHEAD_LOCAL_PUBLIC_URL=https://masthead.example` they go out, with links to that name. The same paths answer at the local port.

Scripts and other tools can sign in there as well: see `scripts/test-engine/renown.ts`. The rest of this page is about working with real accounts.

## With accounts

Everyone signs in, also on your own computer. The reactor checks each action against the policy in its document, so it has to know who signed it. There is no mode without sign-in.

You need a wallet in your browser, such as MetaMask, and an internet connection. Signing in goes through Renown, at `https://www.renown.id`. It costs nothing.

## Start

1. Sign the Switchboard in, once, in the project's folder:

   ```bash
   pnpm exec ph-cli login
   ```

   This opens Renown in your browser. The Switchboard's key and its sign-in are then in `.ph/`.

2. Start Vetra:

   ```bash
   pnpm vetra
   ```

3. Open the address it prints for Vetra Studio. Press the Renown button at the bottom left, then **Connect**, and sign in with your wallet.
4. Create a publication. Until the app has a button for it, send this to `http://localhost:7782/graphql/masthead-api`, with the header `Authorization: Bearer …` and a token from `pnpm exec ph-cli access-token`. That token is for the wallet of step 1. The origin is anything random; the same one never makes a second publication.

   ```graphql
   mutation {
     mastheadCreatePublication(
       origin: "9b2f0c1e-something-random"
       name: "The Daily"
       timezone: "Europe/Berlin"
       language: "en"
       me: { name: "Ada" }
     ) {
       address
     }
   }
   ```

   In Vetra Studio the drive then appears by itself. In another Connect, add it by its address. It belongs to Masthead: nobody can share, rename or delete it there. A drive that you create with **Create New Drive** can't become a publication.

The settings are in the project already: the four flags in `connect.reactor.featureFlags` of `powerhouse.config.json`, and `auth` in `hosts/switchboard/host.js`.

## The app alone

To work on the interface you need no wallet, no Switchboard and no Connect:

```bash
pnpm app
```

It opens `http://localhost:5180/editors/masthead/dev/` with a sample publication. Its clock starts on Tuesday 12 January 2027 at 09:18, 41 minutes before a slot. The documents' own reducers decide what is allowed, and a reload starts over.

The address says what to show, for example `?as=dario&theme=dark` or `?state=empty#/calendar`:

- `as`: `noor` (admin), `dario` (editor), `mika` or `wren` (authors).
- `with`: a second person beside the first, in the same newsroom, to see what happens when two write at once.
- `state`: `sample`, `busy` (some 200 posts, the old ones load once you go back to them), `empty`, `loading`, `signed-out`, `not-ready`, `no-publication`, `may-not-create`, `not-a-member`, `failed`.
- `delay`: how long the server takes to answer, in milliseconds. `delay=2500` is a slow connection.
- `no-drive`: a new publication's drive doesn't open.
- `primitives`: every button, field and menu on one page.

Press Ctrl+K for the rest: continue as somebody else, go offline, take the AI's key away, type "jump" to see a post go out, or type "lose" to have the next thing done without an answer, as when a connection breaks. As on a real Switchboard, the server looks every 15 seconds, so it takes up to 25.

Connecting a channel works there as well, with the real form of each piece and pretended services. Type `wrong` as a token or key to see one refused. The palette also switches the Switchboard's workflows off. When a piece changes its form, `pnpm exec vitest run -u editors/masthead/dev` writes it down again for the page.

What things are called in the app is in `docs/words.md`. The sample is in `editors/masthead/dev/`, the newsroom behind it in `editors/masthead/lib/memory-*.ts`. Neither ships with the package, and a test sees to that.

Words that aren't saved are kept in the browser's `localStorage`, for each person and post. That goes for the texts of a post, notes, half-written requests for changes, new texts for a place that has refused a post, and what somebody has begun on New post. If the browser is full or keeps nothing, the page says so and offers to copy them. If somebody signs out in Masthead, it saves first and asks if something can't be saved. After a sign-out elsewhere, such as in Connect, the words stay for seven days: Masthead shows them to nobody else, offers them to that person when they are back, and deletes them after that. `editors/masthead/lib/sign-out.ts` has the rule. To see it, open the palette with Ctrl+K and choose **Sign out as in Connect**.

On the dev page `newsroom` is there in the browser's console. Besides what the palette offers, it can:

- `newsroom.deskOf("dario").snapshot().actions`: do something as a colleague, without leaving your own desk;
- `newsroom.loseNextAnswer()`: carry out the next action, and lose its answer;
- `newsroom.refuseNext("x")`: let a channel refuse the next post that it gets;
- `newsroom.setPublishing(false)`: stop all publishing, as whoever runs the server can;
- `newsroom.skip(milliseconds)`: set the clock ahead.

An address with `gone` or `missing` in it is an image that Masthead can't copy, one with `later` can be copied once somebody has it tried again, and `slow` takes several tries. One with `subscribers` in it is a link that the server can't open.

## If something is missing

Masthead tests at the start whether the permissions work, and refuses everything otherwise. The Switchboard's log says what to do, and so does this query at `http://localhost:7782/graphql/masthead-api`:

```graphql
{
  mastheadFeatures {
    ready
    missing
  }
}
```

- **"Sign the Switchboard in"** also comes when an earlier sign-in has run out. Repeat step 1 and restart.
- **"Only people chosen by whoever runs this Switchboard"**: `pnpm vetra` lets everybody create publications. Anywhere else, add the address to `MASTHEAD_FOUNDERS`.
- **Connect stays at "Loading editor"**: it keeps its reactor in a shared worker, and Powerhouse 6.3.9 leaves the model of groups out of that worker. Without the groups Connect can't tell who may read, and shows nothing of a publication. This project's own Connect keeps its reactor on the main thread, by the `kind` `in-process` of the backend in `hosts/connect/host.js`. Do the same in the other one, or open it with `?reactorClient=in-process`. Vetra Studio isn't affected.
- **Restart after changing a setting.** Masthead tests the permissions once, at the start, and remembers the answer.
- **Don't delete `.ph/.keypair.json` alone.** Only the key that made the documents can change their members, and the drives belong to it. To start afresh, stop Vetra and delete all of `.ph/`.
- **"The publications on this Switchboard belong to another key of it"**: the key is a new one, for example because `.ph/` wasn't kept when the Switchboard moved. See "A new key of the Switchboard" in `operations.md`.
- **"Document … had its id as a slug"** in the log: somebody has given a document of theirs the id of one of Masthead's as its slug, which Powerhouse 6.3.9 doesn't prevent. Masthead has taken the slug away again, and nothing has to be done. See `operations.md` if it goes on.
- **Coding agents** aren't signed in. Through `reactor-mcp` they can use drives that are open, and see nothing of a publication.

## Working with several people

Open Vetra Studio in a second browser profile with another wallet. An admin adds that address with `mastheadAddMember`. `mastheadMe` tells everyone who isn't a member which address to pass on.

## On another Switchboard

The files in `hosts/` count only in this project. A Switchboard that runs Masthead as a package needs these variables, a sign-in with `ph login`, and, if the reactor is to check the roles as well, the four `REACTOR_` flags, which every Connect that syncs with it needs, too:

```
AUTH_ENABLED=true
DOCUMENT_PERMISSIONS_ENABLED=true
REACTOR_DOCUMENT_DECISIONS=true
REACTOR_AUTH_ENFORCEMENT=true
REACTOR_AUTH_GROUPS=true
REACTOR_AUTH_CONDITIONS=true
MASTHEAD_FOUNDERS=0x…,0x…
```

`MASTHEAD_TEAM_ONLY=true` ends the warning about other people's workflows: see [Who can read drafts](who-can-read-drafts.md).

`MASTHEAD_FOUNDERS` says who may create a publication, besides `ADMINS`. With `*`, everybody who is signed in may, and each publication spends the AI budget of the Switchboard's key.

Never set `SKIP_CREDENTIAL_VERIFICATION`: anybody could then sign in as anybody, and Masthead refuses to run. Run one Switchboard process only. Two at once on the same database aren't supported, since the locks are in memory. A rolling deployment is two at once: see `operations.md`.

## How pages see changes

`mastheadRoom` answers from one copy of each publication in memory (`subgraphs/masthead-api/room/`). It reads a document again only after somebody has told it of a change. So **everything that changes a post, a publication or a group goes through `write` or `apply` in `writes.ts`**, or calls `beforeChange` of `room/news.ts` itself, and what that gives once the change is over. What changes beside the document, such as a copy of an image, is told with `afterChange`. What changes several documents at once is wrapped in `together`, so that no answer holds half of it. `MASTHEAD_ROUNDS=100 pnpm exec vitest run subgraphs/masthead-api/room/random-run.test.ts` looks for what was forgotten.

## Deleting a publication

Masthead has no button for it. An administrator of the Switchboard deletes the publication's drive. Nobody can open the publication then, and its slug is free. The next start deletes the publication and its groups, and says so in the log. The posts stay in the database.

Masthead deletes finished documents by itself in this case and in one other: the connection of a channel that its publication certainly doesn't have any more. For everything else that you write: that something can't be found proves nothing. Ask `isDeleted` or `ifNotGone` in `permissions/by-id.ts`, or look for the note `NOT_IN_USE`, which a document has until it is finished.

And what is found can be shown as it was a while ago. So before something goes because a document doesn't have it any more, call `requireCurrent` with that very document: it asks the log.

## Which publication has an address

`publicationAt` in `subgraphs/masthead-api/addresses.ts` says it, also for an address that a publication had before. Never compare the addresses in the publications themselves. `moveTo` changes one: it enters the new address first, and gives the old one up afterwards.

## Whether a post may go out

`checkHistory` has three answers: yes, no with a `reason`, and `later`, when it couldn't read something. `later` says nothing of the post. Ask again after a while, and never hold a post for good because of it.

## Changing a policy, or the model of a document

Each document keeps the policy that it was made with, and the history of a post is checked against it before the post is published. So a policy in `permissions/policy.ts` isn't edited once a version with it is released. `POLICIES` there has every policy of each kind, today's first, and says how to add one. At the next start, the documents that exist get the new one.

For a new version of a model, follow Powerhouse's guide. A post that the Switchboard has upgraded can still be published. Masthead doesn't upgrade documents by itself yet: whoever adds the first version 2 decides when that happens.

## Tests

`pnpm test` needs none of this. Tests of the API start from one of two bases in `subgraphs/masthead-api/`:

- `testing.ts`: a Switchboard in memory. Fast, and lets every write through. For what the API checks itself.
- `testing-reactor.ts`: a real reactor with all permissions on, and people who sign with keys of their own. For what the reactor decides.

Both decide on the Switchboard's grants with Powerhouse's own rules, from `testing-permissions.ts`. Its `doors` are what somebody can do past Masthead.

Some more start a real Switchboard with the built package, in a copy of the project and with nothing outside this computer. They aren't part of `pnpm test`, and take some minutes. Run them after every update of Powerhouse:

- `pnpm test:engine engine.real`: connecting a channel and sending. See `docs/engine-notes.md`.
- `pnpm test:engine claims.real`: somebody who takes the ids of Masthead's documents as slugs, while a publication is being made and in a loop. It prints a table of what that costs both sides. Run it also after a change of `permissions/own-id.ts` or `permissions/create.ts`.
- `pnpm test:page`: two people work on a post, each with a page that knows nothing but `docs/page-api.md`. Run it also after a change of that contract.

`pnpm test:engine` runs the first two.

A test that has to run with `SKIP_CREDENTIAL_VERIFICATION` sets `MASTHEAD_TESTS_TRUST_ANY_SIGN_IN=true` as well. Nothing else may.

`pnpm build` also checks that the built package imports nothing that `package.json` doesn't list as a dependency or peer dependency.
