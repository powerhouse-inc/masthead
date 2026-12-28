/** Every primitive in every state, for a look and for the keyboard. */
import { useEffect, useState, type ReactNode } from "react";
import {
  Avatar,
  Button,
  ChannelMark,
  Chip,
  Dialog,
  EmptyState,
  Field,
  IconButton,
  LinkButton,
  Menu,
  SidePanel,
  StatusMark,
  Switch,
  TabPanel,
  Tabs,
  Tooltip,
  useToaster,
} from "../ui/index.js";
import { MovingDemo } from "./MovingDemo.js";
import { loadFonts } from "../ui/fonts.js";
import type { StatusName } from "../ui/StatusMark.js";
import { ToastProvider } from "../ui/Toasts.js";

const STATUSES: StatusName[] = [
  "IDEA",
  "DRAFT",
  "IN_REVIEW",
  "CHANGES_REQUESTED",
  "APPROVED",
  "PUBLISHING",
  "PUBLISHED",
  "ARCHIVED",
  "MISSED",
];

const MODULES =
  "blog substack wordpress ghost medium dev hashnode x linkedin bluesky mastodon threads instagram facebook mailchimp buttondown telegram discord slack webhook unknown".split(
    " ",
  );

const Section = ({ name, children }: { name: string; children: ReactNode }) => (
  <section className="border-t-[1.5px] border-mh-rule py-5">
    <h2 className="mh-label">{name}</h2>
    <div className="flex flex-wrap items-start gap-3">{children}</div>
  </section>
);

function Everything() {
  const { say } = useToaster();
  const [isOn, setOn] = useState(false);
  const [tab, setTab] = useState<"week" | "month">("week");
  const [open, setOpen] = useState<"panel" | "dialog" | null>(null);
  const [text, setText] = useState("");
  return (
    <main className="px-(--mh-gutter) py-6">
      <h1 className="mb-6 font-mh-head text-mh-h-xl leading-none">
        Primitives
      </h1>
      <Section name="Button">
        <Button look="solid">Approve</Button>
        <Button>Open the post</Button>
        <Button look="quiet">New post</Button>
        <Button look="blue">Use it</Button>
        <Button icon="copy">Copy the text</Button>
        <Button busy>Saving</Button>
        <Button look="solid" why="You wrote part of it. Dario has to approve.">
          Approve
        </Button>
        <LinkButton href="#/" icon="out">
          Open Substack
        </LinkButton>
        <IconButton icon="close" label="Close" />
      </Section>
      <Section name="Chip and switch">
        <Chip moduleId="x" onClick={() => undefined}>
          X
        </Chip>
        <Chip isOn={isOn} onClick={() => setOn(!isOn)}>
          Only mine
        </Chip>
        <Switch isOn={isOn} onChange={setOn} label="Bluesky" />
        <Switch isOn disabled onChange={setOn} label="Blog" />
      </Section>
      <Section name="Field">
        <Field
          label="Name"
          hint="Others see it."
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Field label="Link" error="The link has to start with https://" />
        <Field as="select" label="Time zone">
          <option>Lisbon</option>
          <option>Berlin</option>
        </Field>
        <Field as="textarea" label="What should change?" />
      </Section>
      <Section name="Marks">
        {STATUSES.map((status) => (
          <StatusMark key={status} status={status} />
        ))}
        {MODULES.map((id) => (
          <ChannelMark key={id} moduleId={id} name={id} />
        ))}
        <ChannelMark moduleId="x" name="X" state="on" size="l" />
        <ChannelMark moduleId="x" name="X" state="trouble" size="l" />
        <ChannelMark moduleId="x" name="X" size="s" />
        <Avatar name="Noor Halvorsen" />
        <Avatar name="Dario Okonjo" look="solid" />
        <Avatar name={null} />
      </Section>
      <Section name="Tabs">
        <div>
          <Tabs
            name="demo"
            label="View"
            tabs={[
              { id: "week", label: "Week" },
              { id: "month", label: "Month" },
            ]}
            selected={tab}
            onSelect={setTab}
          />
          <TabPanel name="demo" selected={tab}>
            <p className="mt-2">This is the {tab}.</p>
          </TabPanel>
        </div>
      </Section>
      <Section name="What floats">
        <Menu
          label="Slots"
          note="Free slots"
          items={[
            { key: "a", label: "Sun 17 Jan, 10:00", hint: "Ask the workshop" },
            { key: "b", label: "Tue 19 Jan, 16:00", isChecked: true },
            { key: "c", label: "Go to the desk", href: "#/desk" },
          ]}
        >
          {(trigger) => <Button {...trigger}>Open a menu</Button>}
        </Menu>
        <Button onClick={() => setOpen("panel")}>Open a side panel</Button>
        <Button onClick={() => setOpen("dialog")}>Open a dialog</Button>
        <Tooltip text="Teasers wait for this link.">
          {(props) => <Button {...props}>Hover or focus me</Button>}
        </Tooltip>
        <Button
          onClick={() =>
            say({ text: "Moved.", undo: () => say({ text: "Undone." }) })
          }
        >
          Show a toast
        </Button>
        <Button
          onClick={() => say({ text: "You are offline.", isRefusal: true })}
        >
          Show a refusal
        </Button>
      </Section>
      <Section name="Moving">
        <MovingDemo />
      </Section>
      <Section name="Empty state">
        <EmptyState
          title="Nothing is planned"
          action={<Button look="solid">New post</Button>}
        >
          Give a post a slot and it shows up here.
        </EmptyState>
      </Section>
      {open === "panel" && (
        <SidePanel
          title="LinkedIn"
          start={<ChannelMark moduleId="linkedin" size="l" />}
          onClose={() => setOpen(null)}
        >
          <Field label="Access token" />
        </SidePanel>
      )}
      {open === "dialog" && (
        <Dialog title="Switch X off?" onClose={() => setOpen(null)}>
          <p>Two planned posts go there.</p>
          <div className="mt-4 flex gap-2">
            <Button look="solid" onClick={() => setOpen(null)}>
              Switch it off
            </Button>
            <Button onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

export function Primitives() {
  useEffect(() => void loadFonts(), []);
  return (
    <div className="mh">
      <div className="mh-beside">
        <div className="mh-app">
          <ToastProvider>
            <div className="mh-scroll">
              <Everything />
            </div>
          </ToastProvider>
        </div>
      </div>
    </div>
  );
}
