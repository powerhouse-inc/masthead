/**
 * What a text can have besides words, for those who don't know the signs for it.
 * The buttons write the same Markdown as the keys do.
 */
import type { RefObject } from "react";
import { IconButton, type IconName } from "../../ui/index.js";
import { begun, linked, marked, typeInto, type Typed } from "./typing.js";

type Make = (text: string, from: number, to: number) => Typed;

const isMac = () => /Mac|iPhone|iPad/.test(navigator.userAgent);

const WAYS: { icon: IconName; label: string; key?: string; make: Make }[] = [
  {
    ...{ icon: "heading", label: "Heading" },
    make: (...at) => begun(...at, "## "),
  },
  {
    ...{ icon: "bold", label: "Bold", key: "B" },
    make: (...at) => marked(...at, "**"),
  },
  {
    ...{ icon: "italic", label: "Italic", key: "I" },
    make: (...at) => marked(...at, "_"),
  },
  {
    ...{ icon: "link", label: "Link", key: "K" },
    make: (...at) => linked(...at),
  },
  { icon: "list", label: "List", make: (...at) => begun(...at, "- ") },
];

export function Formatting({
  input,
}: {
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const modifier = isMac() ? "⌘" : "Ctrl+";
  return (
    <div role="group" aria-label="Formatting" className="mh-formatting">
      {WAYS.map(({ icon, label, key, make }) => (
        <IconButton
          key={icon}
          icon={icon}
          label={key ? `${label} (${modifier}${key})` : label}
          // The words stay marked, and a phone keeps its keyboard open.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const area = input.current;
            if (!area) return;
            const { value, selectionStart, selectionEnd } = area;
            typeInto(area, make(value, selectionStart, selectionEnd));
          }}
        />
      ))}
    </div>
  );
}
