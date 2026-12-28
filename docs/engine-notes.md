# The engine bridge: what a maintainer must know

Masthead decides that a post goes out; the environment's workflow engine
(`@powerhousedao/reactor-workflow`, pinned at the Powerhouse version) sends it.
Each channel has one hidden workflow with a manual trigger and one step, which
runs that channel's piece's `publish` action exactly once. The code is in
`subgraphs/masthead-api/engine/`.

## How Masthead reaches the engine

The engine is the `workflow-runtime` subgraph, served in the same process. From
a subgraph of ours (`runtime.ts`):

- **Queries** go through `graphqlManager.executeSubgraph("workflow-runtime", …)`,
  which is public and runs queries only.
- **Mutations** (`fire`, `createSecret`, `deleteSecret`, `checkConnection`,
  `startOAuth`, `cancelRun`) have no such door, so they call the resolver map
  `getSubgraphByName("workflow-runtime").resolvers.WorkflowRuntimeMutations`
  directly. That map is **not documented**. `pnpm test:engine` runs the real
  engine and fails if it moves, so run it after every Powerhouse update.

Masthead acts towards the engine as a fixed address, `SYSTEM`, that nobody has a
key for. Every call passes it as the caller. The engine checks the caller's read
access to each document, so `SYSTEM` must be able to read the connections and
workflows — which is why their policy grants it read (see "The drive" below).

If workflows are off, `executeSubgraph`/the resolver map is absent; the bridge
answers with `AskLater` and `mastheadFeatures.workflows` is false. Everything
that needs the engine is refused with the reason; the blog and hand-offs don't.

## The drive

The connections and workflows live in a drive of their own, `masthead-channels`,
made like every other Masthead drive (`engine/drive.ts`), with no parents and a
policy that only the Switchboard's key may change and only `SYSTEM` may read.
Whoever may read a workflow may start it, so **nobody but Masthead gets in** —
no member, no stranger, not even an admin of the Switchboard. An admin could
still open the drive by hand; the start locks it again.

Each channel's two documents are unlisted and hang only under that drive. They
are found by a note in the permission tables, never by a title, so a stranger
who guesses an id learns nothing.

**A document's policy names the operations** that the Switchboard may run on it
(`OPERATIONS` in `workflows.ts`). If a new version of Masthead uses others, the
channels stay connected: a document with another list still counts as ours, as
long as everything else in its policy is today's, and the start and the next send
allow it today's operations. Any other change of that policy makes every channel
"not connected", so it needs a way for the documents that exist.

**Removing a channel disconnects it first**, under the same locks, and is refused
while a post is going out there. Masthead notes for each connection which
publication its channel is in (`seal-store.ts`). At the start it takes down the
connections whose channel is gone, once the engine runs. Only that one
publication can say so: it has to be found by its id and not list the channel, and
it is asked again right before. A publication that isn't found or can't be read
says nothing, and its connections stay, because deleted secrets can't be brought
back. So they also stay if somebody deletes the whole publication.

## Never twice, and after a crash

- **One attempt.** The step sets `retry.maxAttempts: 1`; the policy's default
  doesn't count. The step has no timeout, so the piece's own holds. The policy
  is `PARALLEL` (Masthead queues by itself) and `IGNORE`.
- **The pinned version must run.** The engine quietly runs another version if
  the pin is missing. `send` checks `blockResolutions` for an `exact` match
  first and sends nothing otherwise.
- **Our own pieces carry the package's version.** After a release the pins no
  longer match, so the start (`prepare`) moves every channel's pin to the
  installed version and publishes the workflow again. A send does the same by
  itself if it finds a stale pin.
- **"Not sent" and "refused" need a witness.** The engine writes a run before
  its step starts, so after a crash Masthead looks a delivery up by its id in the
  run list. But the journal loses runs: after 30 days
  (`PH_WORKFLOWS_RUN_RETENTION_DAYS`), with the workflow of a channel that was
  disconnected, and when a database is restored. So Masthead notes by itself how
  many runs it has begun for each delivery (`tries.ts`), before the first one
  waits for its turn and again before each one begins. A run that certainly sent
  nothing doesn't count. If the journal has fewer, if there is no note, or if a
  run says that it was a repeat and the one before it is missing, only "sent" and
  "running" pass, and everything else is **unclear**. The notes lie in the same
  database as the journal, so a backup has both or neither.
- **A run that says `FAILED` may have been sent.** `results.ts` sorts the
  outcomes by the error's name. A timeout, a crash or an unknown error is
  unclear. A `PENDING` run still goes out by itself, also after a restart.
- **One send at a time per channel**, and never a second run of a delivery that
  is still going: `send` asks the engine first. A refused or unclear result that
  the process is already handling is not started again.

## The seal

A stranger can build a workflow of their own that names a channel's connection
and so post something nobody approved (they never see the secrets, and the
connection runs only with its own piece). The seal stops that, end to end:

- On connect, Masthead makes a key, keeps it in its own table
  (`engine/seal-store.ts`, in the subgraph's `relationalDb`, so it survives a
  restart and Masthead can read it to sign) and mirrors it as the connection
  secret `mastheadSeal`, which the piece reads to check.
- Every send carries a seal (`pieces/shared/seal.ts`) over the whole post and
  the time, computed the same way on both sides. The piece contacts nobody if the
  seal is missing, wrong or expired, and says `NotApproved`. That is no refusal
  by the channel: the bridge makes it "not sent", or unclear on a repeat. See
  `docs/pieces.md`, "Masthead's seal".
- A seal holds as long as a run may wait in the engine before its step, and five
  minutes more. Both come from `LONGEST_WAIT_SECONDS`. Within that time, a copy
  of a run that somebody else starts would go out a second time, because the
  piece looks for an earlier try only on a repeat. Nobody but Masthead can read a
  run, so nobody can copy one.
- The key in the table is the one that signs. Without it nothing is started: the
  send says "not sent, connect the channel again", and so does the check. A crash
  while connecting leaves the channel off, because the workflow is enabled last.
  Connecting again writes one new key to both.

## What binds a connection to its piece

The engine binds a connection to a piece by the **package name only**. A step of
any other piece gets `ConnectorMismatchError` and not the connection. A step of
ours in the installed version runs the local bundle. For another version the
engine asks the registry and npm, and falls back to the local bundle if nobody has
it. So a stranger's step with our connection runs **our** code, not theirs — and
the seal then refuses it. `pnpm test:engine` runs all of these.

**Whoever can publish under our pieces' names gets the secrets of the channels.**
If a registry that the Switchboard asks, or npm, has a version of
`@froid1911/piece-masthead-…` that isn't installed, a step that pins this version
runs the code from there, with our connection. In a trial with a stand-in for the
registry, a signed-in stranger's workflow got a channel's address, its secret and
the seal's key that way. The seal doesn't help: it is our code that checks it.

So **the scope `@froid1911` has to be ours in every registry in use**, on npm too.
Names that the engine refuses to download, such as one with a `+`, would close
this, but a Switchboard that loads Masthead itself from a registry's address
(`PH_REGISTRY_PACKAGES`) refuses such names as well, and then nothing could be
sent. The names stay as they are until Powerhouse binds a connection to the
installed piece, and not only to its name.

## For whoever runs the environment

1. **Document-event triggers do no read-check (Powerhouse 6.3.9).** A signed-in
   stranger can build a workflow whose trigger fires on every document
   operation and so receive the verbatim input of operations on a publication
   they cannot read — a changed setting, a post's edited body, a comment. This
   is not Masthead's and affects every package. Until Powerhouse fixes it, only
   people who may read everything should be allowed to create workflows on a
   Switchboard that runs Masthead.
2. **Ask no registry in which others can publish under `@froid1911`.** See above.
3. **In production** set `PH_WORKFLOWS_ENABLED=true`, give Postgres a
   `PH_WORKFLOWS_SECRETS_MASTER_KEY`, and set `PH_WORKFLOWS_SINGLETON_OWNER` to a
   steady name so a restart takes its workflows back at once. Ready-made pieces
   need npm reachable; ours don't.

## What the publisher has to know

- **Note "handed to the engine" in your own table right before you call `send`**,
  and call `outcome` for everything that was left `SENDING`. If that note is
  missing after a restart, `send` was never called, so the post certainly wasn't
  sent. `outcome` can't know that: a delivery that it has never seen is unclear.
  One that waited for its turn in `send` is "not sent".
- **`running` can be the answer after a restart.** The post then goes out by
  itself. Keep the delivery on `SENDING` and ask again. `AskLater` means the same:
  nobody can say yet, never "not sent".
- **Unclear stays unclear** under the same delivery id, whatever a later try says,
  unless it turns out to be sent. A new id knows nothing of the old one, so only
  a person may decide on it.
- **`repeat` only after "unclear", and only when a person has looked and wants to
  send it all the same.** It says that an earlier try may have gone out, so
  nothing is ever "not sent" or "refused" under that id again. After "not sent",
  use the same id **without** `repeat`.
- **After a refusal, use a new id**, also after `RateLimited`: the same id without
  `repeat` only gives the old refusal back.
- **`send` can take 15 minutes and more**, because it waits for the other posts of
  the channel. Don't let one channel hold up the others.
- **Look before each send whether the channel is still there and switched on,** in
  `stop`, the last argument of `send`. It is asked when it is the post's turn,
  right before the engine is told to start. The engine knows neither. A channel that was removed has no connection any more, but
  one that is switched off still sends.
- **A new sign-in counts before `mastheadCheckChannel` runs**, so the account's
  name in the publication can be old. Compare it with `accountOf`, which knows no
  name from the moment somebody starts to sign in until the next check.
- **`reconnect`** comes only if the service itself has ended the sign-in, or
  nobody has signed in yet. If the service that renews it doesn't answer, the post
  is "not sent" and can go out a little later.
- **After a restored database** nobody can tell what went out since the backup.
  Posts that went out then may look scheduled again. Turn publishing off before
  you restore, and look at the channels.

## Trying the real engine

`pnpm test:engine engine.real` builds a copy of the project and runs it on this computer. By
itself, a Switchboard asks others: at the start it loads the lists of pieces from
the registry (`registry.vetra.io`) and from `cloud.activepieces.com`, and it asks
them and npm by name for every piece that isn't installed in the version that a
step pins. The test gives it a registry where nobody answers, refuses every other
connection that would leave the computer (`scripts/test-engine/no-way-out.ts`),
and prints whom it refused.

It also plays two others: a channel's webhook, and a server on the internet whose
images people show in their posts. That one has a public address for the
Switchboard only, and a certificate made for the run. For an outage nobody waits:
the Switchboard starts with its clock ahead (`clock.ts`), and so do the processes
of the pieces, or they would refuse Masthead's seal.
