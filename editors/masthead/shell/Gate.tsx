/** What people see instead of the app: why, and what they can do about it. */
import { useState, type ReactNode } from "react";
import type { Answering, Snapshot } from "../lib/newsroom.js";
import { Button, useToaster } from "../ui/index.js";
import { CreatePublication } from "./CreatePublication.js";

type Closed = Exclude<Snapshot, { status: "ready" }>;

/** The band without a run sheet, with a headline in the place of the clock. */
export function GatePage({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mh-scroll">
      <header className="mh-slab">
        <div className="mh-bar">
          <span className="mh-name">Masthead</span>
        </div>
        <div className="mh-hero pt-6!">
          <h1 className="pb-5.5 font-mh-head text-[clamp(38px,6.4cqw,84px)] leading-none text-balance">
            {title}
          </h1>
          <div className="mh-rail" aria-hidden="true">
            <div className="mh-line" />
          </div>
        </div>
      </header>
      <main className="grid max-w-[calc(640px+2*var(--mh-gutter))] justify-items-start gap-4 px-(--mh-gutter) pt-8 pb-20 text-mh-lg wrap-anywhere">
        {children}
      </main>
    </div>
  );
}

export function Gate({ snapshot }: { snapshot: Closed }) {
  switch (snapshot.status) {
    case "loading":
      return (
        // Most of the time it is over before anybody could read it.
        <div className="mh-late h-full">
          <GatePage title="One moment">
            <p role="status">Masthead is getting the publication.</p>
          </GatePage>
        </div>
      );
    case "signed-out":
      return (
        <GatePage title="Sign in to work here">
          <p>
            Masthead signs what you do with your name: an approval counts
            because it is yours. So everybody signs in, with Renown.
          </p>
          <Button look="solid" onClick={() => snapshot.signIn()}>
            Sign in with Renown
          </Button>
        </GatePage>
      );
    case "not-ready":
      return (
        <GatePage title="Some settings are missing">
          <p>
            This environment can’t keep Masthead’s promise yet, that nothing
            goes out without an approval. Until it can, nothing works. Whoever
            runs it has to do this:
          </p>
          <ul className="grid w-full">
            {snapshot.missing.map((line) => (
              <li
                key={line}
                className="border-t-[1.5px] border-mh-rule py-3 last:border-b-[1.5px]"
              >
                {line}
              </li>
            ))}
          </ul>
          <Button look="solid" onClick={() => snapshot.retry()}>
            Check again
          </Button>
        </GatePage>
      );
    case "no-publication":
      return <CreatePublication snapshot={snapshot} />;
    case "not-a-member":
      return (
        <GatePage title="You aren’t a member here">
          <p>{snapshot.reason}</p>
          <Address address={snapshot.address} />
          <p className="text-mh-md text-mh-ink-soft">
            Admins add people in Masthead’s settings, by this address. A share
            in Connect isn’t enough.
          </p>
        </GatePage>
      );
    case "drive-open":
      return (
        <GatePage title="This drive is open">
          <p>{snapshot.reason}</p>
          {snapshot.protect && <Protect protect={snapshot.protect} />}
        </GatePage>
      );
    case "failed":
      return (
        <GatePage title="The publication didn’t load">
          <p>{snapshot.message}</p>
          <Button look="solid" onClick={() => snapshot.retry()}>
            Try again
          </Button>
        </GatePage>
      );
  }
}

/** One's own address, to give to an admin. */
function Address({ address }: { address: string }) {
  const { say } = useToaster();
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => say({ text: "Your address is copied." }),
      () => say({ text: "Select the address and copy it.", isRefusal: true }),
    );
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-mh-page bg-mh-wash px-3 py-2.5">
      <span className="min-w-0 text-mh-md break-all">{address}</span>
      <Button icon="copy" onClick={() => void copy()}>
        Copy your address
      </Button>
    </div>
  );
}

function Protect({ protect }: { protect: () => Answering }) {
  const { say } = useToaster();
  const [isBusy, setBusy] = useState(false);
  async function close() {
    setBusy(true);
    const answer = await protect();
    setBusy(false);
    if (!answer.ok) say({ text: answer.error.message, isRefusal: true });
  }
  return (
    <Button look="solid" busy={isBusy} onClick={() => void close()}>
      Close the drive
    </Button>
  );
}
