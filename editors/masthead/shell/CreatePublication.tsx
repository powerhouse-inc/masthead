/** An empty drive: a publication gets a new one of its own instead. */
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import {
  guessFrom,
  LANGUAGES,
  problemsOf,
  TIMEZONES,
} from "../lib/new-publication.js";
import type { NewPublication, Snapshot } from "../lib/newsroom.js";
import { Button, Field, useToaster } from "../ui/index.js";
import { GatePage } from "./Gate.js";
import { useHost } from "./host.js";

type NoPublication = Extract<Snapshot, { status: "no-publication" }>;

export function CreatePublication({
  snapshot: { createPublication, reason },
}: {
  snapshot: NoPublication;
}) {
  if (createPublication === null) {
    return (
      <GatePage title="There is no publication here">
        <p>{reason ?? "You can’t create one. Ask whoever runs this server."}</p>
      </GatePage>
    );
  }
  return (
    <GatePage title="Create your publication">
      <p>
        It gets a drive of its own, which only its members can open. You can
        delete this empty one afterwards.
      </p>
      <CreateForm create={createPublication} />
    </GatePage>
  );
}

function CreateForm({
  create,
}: {
  create: NonNullable<NoPublication["createPublication"]>;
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
      try {
        await openDrive(answer.value);
      } catch {
        // It exists by now, so nobody should create it a second time.
        const text = `“${input.name.trim()}” is ready, but Connect couldn’t open it. Add this drive there: ${answer.value.address}`;
        say({ text, isRefusal: true });
      }
    } else {
      say({ text: answer.error.message, isRefusal: true });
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
        <Button look="solid" type="submit" busy={isBusy}>
          {isBusy ? "Creating it" : "Create the publication"}
        </Button>
      </div>
    </form>
  );
}
