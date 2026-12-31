/** An empty drive: a publication is set up in it, or gets a new one of its own. */
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  guessFrom,
  LANGUAGES,
  problemsOf,
  TIMEZONES,
} from "../lib/new-publication.js";
import type { NewPublication, Snapshot } from "../lib/newsroom.js";
import { useMade, type MadePublication } from "../lib/use-made.js";
import { wordsOf } from "../lib/use-newsroom.js";
import { Button, Field, useToaster } from "../ui/index.js";
import { Address, GatePage } from "./Gate.js";
import { useHost } from "./host.js";

type NoPublication = Extract<Snapshot, { status: "no-publication" }>;

export function CreatePublication({
  snapshot: { createPublication, reason },
}: {
  snapshot: NoPublication;
}) {
  const [made, setMade] = useMade();
  if (made) return <Made made={made} onEnd={() => setMade(null)} />;
  if (createPublication === null) {
    return (
      <GatePage title="There is no publication here">
        <p>
          {reason ??
            "You can’t create one. Ask whoever looks after your workspace."}
        </p>
      </GatePage>
    );
  }
  return (
    <GatePage title="Create your publication">
      <p>
        Only its members will be able to work in it. You can add them once it is
        there.
      </p>
      <CreateForm create={createPublication} onMade={setMade} />
    </GatePage>
  );
}

function CreateForm({
  create,
  onMade,
}: {
  create: NonNullable<NoPublication["createPublication"]>;
  onMade: (made: MadePublication | null) => void;
}) {
  const { openDrive } = useHost();
  const { say } = useToaster();
  const [input, setInput] = useState<NewPublication>(() => ({
    name: "",
    myName: "",
    ...guessFrom(
      navigator.languages,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    ),
  }));
  const [problems, setProblems] = useState<ReturnType<typeof problemsOf>>({});
  const [isBusy, setBusy] = useState(false);
  const change = (part: Partial<NewPublication>) => {
    setInput((before) => ({ ...before, ...part }));
    setProblems({});
  };

  async function submit(form: HTMLFormElement) {
    const found = problemsOf(input);
    flushSync(() => setProblems(found));
    if (Object.keys(found).length > 0) {
      form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      return;
    }
    setBusy(true);
    const answer = await create({
      ...input,
      name: input.name.trim(),
      myName: input.myName.trim(),
    });
    if (answer.ok) {
      const drive = answer.value;
      try {
        await openDrive(drive);
      } catch {
        // It exists by now, so nobody should create it a second time.
        onMade({ name: input.name.trim(), drive });
      }
    } else {
      say({ text: wordsOf(answer.error), isRefusal: true });
    }
    setBusy(false);
  }

  return (
    <form
      className="grid w-full max-w-120 gap-4 text-mh-md"
      noValidate
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        void submit(event.currentTarget);
      }}
    >
      <Field
        label="Name of the publication"
        value={input.name}
        error={problems.name}
        autoComplete="off"
        onChange={(event) => change({ name: event.target.value })}
      />
      <Field
        label="Your name"
        hint="You become its first admin."
        value={input.myName}
        error={problems.myName}
        autoComplete="name"
        onChange={(event) => change({ myName: event.target.value })}
      />
      <Field
        as="select"
        label="Time zone"
        hint="Slots and all times are on this clock, for everybody."
        value={input.timezone}
        onChange={(event) => change({ timezone: event.target.value })}
      >
        {TIMEZONES.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll("_", " ")}
          </option>
        ))}
      </Field>
      <Field
        as="select"
        label="Language"
        hint="What you publish in."
        value={input.language}
        onChange={(event) => change({ language: event.target.value })}
      >
        {LANGUAGES.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </Field>
      <div>
        <Button
          look="solid"
          type="submit"
          busy={isBusy}
          busyLabel="Creating it"
        >
          Create the publication
        </Button>
      </div>
    </form>
  );
}

/** The publication is there, and Connect doesn't show it yet. */
function Made({
  made: { name, drive },
  onEnd,
}: {
  made: MadePublication;
  onEnd: () => void;
}) {
  const { openDrive } = useHost();
  const [isBusy, setBusy] = useState(false);
  const [hasFailed, setFailed] = useState(false);
  async function open() {
    setBusy(true);
    setFailed(false);
    try {
      await openDrive(drive);
      onEnd();
    } catch {
      setFailed(true);
    }
    setBusy(false);
  }
  return (
    <GatePage title={`“${name}” is ready`}>
      <p>
        Only Connect couldn’t open it yet. Don’t create it again: it is at this
        address, and you can also add it in Connect as a drive.
      </p>
      <Address address={drive.address} label="Copy the address" />
      <Button
        look="solid"
        busy={isBusy}
        busyLabel="Opening it"
        onClick={() => void open()}
      >
        Try to open it again
      </Button>
      <p role="alert" className="text-mh-md font-semibold text-mh-red">
        {hasFailed && "It still doesn’t open. Check your connection."}
      </p>
    </GatePage>
  );
}
