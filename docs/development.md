# Developing Masthead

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
4. Choose **Create New Drive**. It is yours, so you can set up a publication in it. From then on the drive belongs to Masthead: you can't share or delete it any more, and only an admin of the Switchboard can open it again.

The settings are in the project already: the four flags in `connect.reactor.featureFlags` of `powerhouse.config.json`, and `auth` in `hosts/switchboard/host.js`.

## The app alone

To work on the interface you need no wallet, no Switchboard and no Connect:

```bash
pnpm app
```

It opens `http://localhost:5180/editors/masthead/dev/` with a sample publication. Its clock starts on Tuesday 12 January 2027 at 09:18, 41 minutes before a slot. The documents' own reducers decide what is allowed, and a reload starts over.

The address says what to show, for example `?as=dario&theme=dark` or `?state=empty#/calendar`:

- `as`: `noor` (admin), `dario` (editor), `mika` or `wren` (authors).
- `state`: `sample`, `empty`, `loading`, `signed-out`, `not-ready`, `no-publication`, `may-not-create`, `not-a-member`, `failed`.
- `no-drive`: a new publication's drive doesn't open.
- `primitives`: every button, field and menu on one page.

Press Ctrl+K for the rest: continue as somebody else, go offline, take the AI's key away, or type "jump" to see a post go out. As on a real Switchboard, the server looks every 15 seconds, so it takes up to 25.

The sample is in `editors/masthead/dev/`, the newsroom behind it in `editors/masthead/lib/memory-*.ts`. Neither ships with the package, and a test sees to that.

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
- **"This drive has no owner"**: drives from the host file, such as `masthead`, belong to nobody. Create a drive of your own, or start with your address as the Switchboard's admin: `ADMINS=0x… pnpm vetra`.
- **"This drive hangs under another one"** or **"has rules of its own"**: somebody got to it while it was new and open. Create another one.
- **Restart after changing a setting.** Masthead tests the permissions once, at the start, and remembers the answer.
- **Don't delete `.ph/.keypair.json` alone.** Only the key that made the documents can change their members, and the drives belong to it. To start afresh, stop Vetra and delete all of `.ph/`.
- **Coding agents** aren't signed in. Through `reactor-mcp` they can use drives that are open, and see nothing of a publication.

## Working with several people

Open Vetra Studio in a second browser profile with another wallet. An admin adds that address with `mastheadAddMember`. `mastheadMe` tells everyone who isn't a member which address to pass on.

## On another Switchboard

The files in `hosts/` count only in this project. A Switchboard that runs Masthead as a package needs these variables, a sign-in with `ph login`, and the same four flags in every Connect that syncs with it:

```
AUTH_ENABLED=true
DOCUMENT_PERMISSIONS_ENABLED=true
REACTOR_DOCUMENT_DECISIONS=true
REACTOR_AUTH_ENFORCEMENT=true
REACTOR_AUTH_GROUPS=true
REACTOR_AUTH_CONDITIONS=true
```

Never set `SKIP_CREDENTIAL_VERIFICATION`: anybody could then sign in as anybody, and Masthead refuses to run. Run one Switchboard process only. Two at once on the same database aren't supported, since the locks are in memory.

## Tests

`pnpm test` needs none of this. Tests of the API start from one of two bases in `subgraphs/masthead-api/`:

- `testing.ts`: a Switchboard in memory. Fast, and lets every write through. For what the API checks itself.
- `testing-reactor.ts`: a real reactor with all permissions on, and people who sign with keys of their own. For what the reactor decides.

Both decide on the Switchboard's grants with Powerhouse's own rules, from `testing-permissions.ts`. Its `doors` are what somebody can do past Masthead.

A test that has to run with `SKIP_CREDENTIAL_VERIFICATION` sets `MASTHEAD_TESTS_TRUST_ANY_SIGN_IN=true` as well. Nothing else may.

`pnpm build` also checks that the built package imports nothing that `package.json` doesn't list as a dependency or peer dependency.
