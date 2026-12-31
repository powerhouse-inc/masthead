# Installing Masthead

For whoever runs a Switchboard and a Connect. Do the steps in this order.

**How this was checked (2026-12-28):** version `1.0.0-dev.1` was packed to a file and installed into a fresh `ph init` project (Powerhouse 6.3.9), with Postgres 16 and a local stand-in for the Renown sign-in. Steps marked **not tried** come from the code or from Powerhouse's docs only.

## 1. Before you start

**Can Masthead live on this Switchboard?** Only if everybody who can create workflows there may read all drafts. See [Who can read drafts](who-can-read-drafts.md). If that isn't so, give Masthead a Switchboard of its own.

You need:

- Powerhouse **6.3.18**, for Switchboard and Connect.
- **Postgres**, for both databases.
- An **S3-compatible bucket** for images and videos.
- A public **https address** for the Switchboard.
- **One** Switchboard process. In a rolling deployment the old one has to stop before the new one starts.
- A **package registry** in which only Masthead's publisher can publish under `@froid1911`, on every registry the Switchboard asks and on npm. The names of Masthead's pieces belong to that scope, and whoever publishes under them can get at the channels' secrets. Ask whoever runs the registry who may publish there.

## 2. Settings of the Switchboard

Set these, then restart. A new setting always needs a restart.

| Variable                                         | What it is for                                                                                                  | Without it                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `AUTH_ENABLED=true`                              | Sign-in                                                                                                         | Masthead refuses everything and says so                                                                 |
| `DOCUMENT_PERMISSIONS_ENABLED=true`              | Access per document                                                                                             | The same                                                                                                |
| The four reactor flags, below                    | Optional. The Switchboard itself then checks the roles, too                                                     | Only Masthead checks them, and says so to admins in the settings                                        |
| `ADMINS`                                         | Wallet addresses of whoever runs the Switchboard                                                                | Nobody is a Switchboard admin, who deletes publications                                                 |
| `MASTHEAD_FOUNDERS`                              | Wallet addresses that may create a publication, or `*` for everyone signed in                                   | Only `ADMINS` can. Others are told their address and asked to pass it on                                |
| `PH_REACTOR_DATABASE_URL`, `DATABASE_URL`        | Postgres, for documents and for Masthead's tables                                                               | Folders in `.ph/`                                                                                       |
| `PUBLIC_URL=https://…`                           | Links to the blog and to images                                                                                 | `publicAddressMissing`. Teasers of blog posts don't go out                                              |
| `PH_ATTACHMENT_STORAGE=s3` and the bucket, below | Images and videos                                                                                               | With Postgres they land in the system's temporary folder, and a restart of the computer can delete them |
| `PH_WORKFLOWS_ENABLED=true`                      | Posting to other places. A project from `ph init` has workflows on already, through `hosts/switchboard/host.js` | `workflowsMissing`                                                                                      |
| `PH_WORKFLOWS_SECRETS_MASTER_KEY`                | Encrypts channel secrets and publications' own AI keys. **64 hex characters** (`openssl rand -hex 32`)          | With Postgres, `workflowsMissing`. See below                                                            |
| `PH_WORKFLOWS_SINGLETON_OWNER`                   | A steady name, if the host name changes at each deploy                                                          | **Not tried.** After a restart, workflows can take a while to come back                                 |

**Watch the master key.** If it is missing with Postgres, or isn't 64 hex characters, `workflows` is `false`, `workflowsMissing` names the variable, and connecting a channel answers with the same sentence. `ready` stays `true`: the blog and hand-offs work without. Keep the key safe, apart from the backups. A new one can't read the old secrets.

**The bucket** (**not tried**): `PH_ATTACHMENT_S3_ENDPOINT`, `…_REGION`, `…_BUCKET`, `…_ACCESS_KEY_ID` and `…_SECRET_ACCESS_KEY`. Keep the bucket private. Masthead doesn't need `PH_ATTACHMENT_URL_SIGNING_SECRET`: it sends images to members itself. Other apps may. See `09-attachments/05-store-attachments.md` in Powerhouse's docs.

**Sign the Switchboard in:** run `ph login` in its folder. Needed only with the four flags; without them its key is enough. All publications belong to that key, `.ph/.keypair.json`, or to `PH_RENOWN_PRIVATE_KEY`. Keep it.

**Never set** `SKIP_CREDENTIAL_VERIFICATION`: Masthead refuses to run with it.

### The reactor flags are optional

Masthead asks the reactor at the start and runs either way. Turn on all four flags or none.

- **Without them,** documents have no policy. The Switchboard's permission tables let only Masthead change a publication's documents, and Masthead checks sign-in, role and signature for every action. A publication can be created in an empty drive that somebody made. Whoever has a right to such a drive can read what is in it, whether they are a member or not. Let only your team sign in where channels are connected.
- **With them,** the reactor checks each action against the policy in its document as well, whatever way it comes. A publication always gets a new drive.

Decide before you create publications: one that was made with the flags can't be used without them, nor the other way round. Masthead then says so, and deletes nothing. Set the flags back to use it again.

To turn them on, do it on the Switchboard AND on every Connect. In `powerhouse.config.json`:

```json
"connect": {
  "reactor": {
    "featureFlags": {
      "documentDecisions": true,
      "authEnforcement": true,
      "authGroups": true,
      "authConditions": true
    }
  }
}
```

Without that file, a Switchboard takes `REACTOR_DOCUMENT_DECISIONS`, `REACTOR_AUTH_ENFORCEMENT`, `REACTOR_AUTH_GROUPS` and `REACTOR_AUTH_CONDITIONS` set to `true` (**not tried**). For Powerhouse's Connect image, put the same JSON into `PH_CONNECT_CONFIG_JSON` (**not tried**).

The flags count for **all packages**. Documents of other packages without a policy stay as open as before. Every Connect that syncs with this Switchboard needs the same flags. Try your other packages with the flags on before you rely on it.

### Connect keeps its reactor on the main thread

In a shared worker, Powerhouse 6.3.9 can't read publications, and Connect stays at "Loading editor". Use the main thread:

- If Connect runs from a project with `hosts/connect/host.js`, set `reactor.backends.main.kind` to `"in-process"` (`ph init` writes `"worker"`).
- Otherwise leave `connect.instance.reactorWorker` at its default, `false`.
- To try it in one browser, open Connect with `?reactorClient=in-process`.

## 3. Install the package

In the Switchboard's project, and in Connect's if that is another one:

```bash
ph install --local @froid1911/masthead@1.0.0-dev.8
```

**Not tried**, since nothing is published yet. Tried instead, with a file made by `npm pack`:

```bash
pnpm add ./froid1911-masthead-1.0.0-dev.8.tgz
```

and in `powerhouse.config.json`:

```json
"packages": [
  { "packageName": "@froid1911/masthead", "version": "1.0.0-dev.8", "provider": "local" }
]
```

pnpm stops the install because of the build script of `core-js`, which comes with a library that counts characters for X. It isn't needed. Set it to `false` under `allowBuilds` in `pnpm-workspace.yaml`.

Loading Masthead from a registry's address, without `--local`, is **not tried**.

Restart the Switchboard and Connect.

**Two messages in the logs that are harmless:** `Failed to load scalars from @froid1911/masthead` (Masthead has none). Connect may also try to fetch the package from the registry and log `Failed to install package` if it isn't there. The installed copy still works.

## 4. Check it

Ask the Switchboard. No sign-in needed:

```bash
curl -s -H 'content-type: application/json' \
  -d '{"query":"{ mastheadFeatures { ready missing workflows workflowsMissing publishing publishingTroubles publicAddressMissing ai aiMissing } }"}' \
  https://your-switchboard/graphql
```

You want `ready`, `workflows` and `publishing` to be `true`, and `publicAddressMissing` to be `null`. `missing` and `aiMissing` say what to set. People read `workflowsMissing`, `publishingTroubles` and `publicAddressMissing` too, so these name no setting: they are about `PH_WORKFLOWS_ENABLED` and `PH_WORKFLOWS_SECRETS_MASTER_KEY`, `MASTHEAD_PUBLISHING`, and `PUBLIC_URL`. The log names all but the last. `publishing` is `false` as long as `ready` is `false`. A master key that is missing or malformed shows in `workflowsMissing`.

The log at the start also shows that the 15 pieces were loaded, and `/graphql/masthead-api` and `/graphql/masthead-blog` registered.

In Connect, "Create New Drive" offers **Masthead**. The page itself says what is missing, or asks you to sign in.

## 5. Protect the Switchboard

- `REQUIRE_AUTHENTICATED_CALLER=true` turns strangers away. Keep the public blog open with `REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS=/graphql/masthead-blog` (with `BASE_PATH` in front, if you set one). Tried: with this, strangers reach `/graphql/masthead-blog` and the pages below `/api/@froid1911/masthead/blog/`, and get 401 on `/graphql/masthead-api`. Not tried with a published article.
- In the **proxy** in front, limit how often one address may ask, and how large a request may be. Masthead can't do that from inside.
- Set `MASTHEAD_TEAM_ONLY=true` only if everybody who can sign in here and create workflows may read all drafts. It ends Masthead's warning about that, and gives nobody any right.

**Outbound:** the Switchboard contacts the channels that you connect, `openrouter.ai` for AI, and the Powerhouse workflow engine also asks `cloud.activepieces.com` for its list of pieces.

## 6. The first publication

1. In Connect, choose "Create New Drive" with the app **Masthead**, and sign in.
2. Under "Create your publication", enter a name, your name, time zone and language, and choose "Create the publication". Masthead sets it up in the empty drive that is open, or in a new one if the reactor enforces policies, and opens it. You are its admin.
3. Add members by wallet address, with a role. **Authors** write and edit their own posts. **Editors** also review, schedule, publish and make videos. **Admins** also change settings, slots, channels and members.
4. Set how many approvals a post needs, under the review rules.

**The first channel:** an admin adds it in the settings, connects it with the details of that platform, and switches it on. A webhook channel needs an address and a secret. The blog needs no account.

**The AI key**, one of these:

- `OPENROUTER_API_KEY` on the Switchboard, for all publications. Other packages, such as Power Chat, read the same variable.
- An admin saves a key of their own in the publication's settings. That needs the master key.

For another service than OpenRouter, set `MASTHEAD_AI_BASE_URL` and `MASTHEAD_AI_API_KEY`. `MASTHEAD_AI_MODEL`, `MASTHEAD_IMAGE_MODEL` and `MASTHEAD_VIDEO_MODEL` change the models.

**The first post:** write it, choose where it goes, send it to review, have it approved by the rules, then give it a time or publish it now.

The button names in this section come from the page as it was when this was written. **Not tried** in the browser with a sign-in.

## What it can cost

- **AI** is paid to OpenRouter (or your service). Masthead stops at a limit per calendar month (UTC): per publication 20 dollars unless an admin changes it, and for all publications on the Switchboard's key together 50 dollars (`MASTHEAD_AI_MONTHLY_USD`). It counts the highest price of a call while it runs. Videos cost the most.
- **The platforms** you post to may charge for their API or their emails. Look at their price lists.
- Hosting: the Switchboard, Postgres and the bucket.

## Updating

Install the new version the same way, restart the Switchboard, and rebuild and restart Connect. At the start Masthead moves its sending workflows to the new version. **Not tried** with two published versions. Back up first: see [Running Masthead](operations.md).

## Deleting a publication

1. **Disconnect every channel** first, in the settings. Otherwise its secrets stay.
2. A Switchboard admin (`ADMINS`) deletes the publication's drive, for example with `mutation { deleteDocument(identifier: "<drive id>") }` at `/graphql/r`.
3. Restart the Switchboard. The log says that the publication and its groups are deleted. The posts stay in the database.

## Taking Masthead off again

**Not tried.** Delete the publications as above, so that no channel stays connected. Then run `ph uninstall @froid1911/masthead` (or remove it from `package.json` and `packages`), and restart. The documents stay in the database. The reactor flags stay on until you take them away, and other documents made with a policy still need them.

## Backup and restore

See [Running Masthead](operations.md). Two things to remember: restore the databases, never rebuild a Switchboard by syncing documents; and set `MASTHEAD_PUBLISHING=off` and `PH_WORKFLOWS_ENABLED=false` before you restore.

## What isn't there yet

- **No channel has been tried with a real account.** Blog, webhook, Mastodon, DEV, WordPress, Ghost, Hashnode, Medium, Bluesky, Telegram, Discord, Slack, LinkedIn, Mailchimp, Buttondown and X are written and tested against stand-ins. Substack and Medium's import are done by hand.
- **No Instagram, Facebook or Threads.**
- **Offline**, you can at most read what was there, and keep words that haven't been sent. Submitting, approving and publishing need the Switchboard. **Not tried** here.
- No button to delete a publication.
- A post can go out up to about ten minutes late, if Masthead's index is behind.
- Masthead runs on one Switchboard process only.
