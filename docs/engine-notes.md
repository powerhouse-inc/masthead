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
- **No run means nothing was sent.** The engine writes a run before the step
  starts. After a crash Masthead looks a delivery up by its id in the run list;
  a `PENDING` run still goes out by itself. A run that merely says `FAILED` may
  have been sent — `results.ts` sorts the outcomes, and a timeout, a crash or an
  unknown error is **unclear**, never "not sent".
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
  the time, computed the same way on both sides. The piece refuses a post whose
  seal is missing, wrong or expired. See `docs/pieces.md`, "Masthead's seal".
- The table is the one that wins. A crash during connect leaves the channel off
  (the workflow is enabled last), so a connecting again writes one key to both
  and no approved post is ever refused for a mismatch.

## What binds a connection to its piece

The engine binds a connection to a piece by the **package name only**, and for
our names it always prefers the local installed bundle, so a stranger's step
with our connection runs **our** code, not theirs — and the seal then refuses
it. This holds only while nobody but us can publish `@froid1911/*` to the
configured registry or to npm. If the environment's registry lets arbitrary
users publish under our name, a signed-in person could run their own code with a
channel's connection and read its secret; the seal would not help. Keep the
registry's publish rights to us. (Reported to Powerhouse; see the report.)

## Two findings for whoever runs the environment

1. **Document-event triggers do no read-check (Powerhouse 6.3.9).** A signed-in
   stranger can build a workflow whose trigger fires on every document
   operation and so receive the verbatim input of operations on a publication
   they cannot read — a changed setting, a post's edited body, a comment. This
   is not Masthead's and affects every package. Until Powerhouse fixes it, only
   people who may read everything should be allowed to create workflows on a
   Switchboard that runs Masthead.
2. **In production** set `PH_WORKFLOWS_ENABLED=true`, give Postgres a
   `PH_WORKFLOWS_SECRETS_MASTER_KEY`, and set `PH_WORKFLOWS_SINGLETON_OWNER` to a
   steady name so a restart takes its workflows back at once. Ready-made pieces
   need npm reachable; ours don't.
