/** Something to be pasted elsewhere, letter by letter. */
import { useEffect, useRef, useState } from "react";
import { Button } from "../../ui/index.js";

export function CopyAddress({
  label,
  hint,
  address,
}: {
  label: string;
  hint?: string;
  address: string;
}) {
  const text = useRef<HTMLElement>(null);
  const [said, setSaid] = useState<"copied" | "select" | null>(null);
  useEffect(() => {
    if (said !== "copied") return;
    const timer = setTimeout(() => setSaid(null), 3000);
    return () => clearTimeout(timer);
  }, [said]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setSaid("copied");
    } catch {
      // Some browsers don't allow it, so it is selected for Ctrl+C.
      if (text.current) getSelection()?.selectAllChildren(text.current);
      setSaid("select");
    }
  }
  return (
    <div>
      <p className="mh-label">{label}</p>
      <div className="flex items-start gap-2 rounded-mh-page bg-mh-wash p-2 pl-3">
        <code
          ref={text}
          className="min-w-0 flex-1 self-center font-mono text-mh-sm break-all"
        >
          {address}
        </code>
        <Button icon="copy" onClick={() => void copy()}>
          {said === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p role="status" className="text-mh-sm not-empty:mt-1">
        {said === "select" && "It is selected. Copy it with your keyboard."}
      </p>
      {hint && <p className="mt-1 text-mh-sm text-mh-ink-soft">{hint}</p>}
    </div>
  );
}
