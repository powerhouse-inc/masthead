/** Signing out here saves first, and asks if something can't be saved. */
import { useRef, useState, type ReactNode } from "react";
import { DAYS_KEPT } from "../lib/sign-out.js";
import { Button, Dialog } from "../ui/index.js";
import { useDrafts } from "../views/composer/drafts.js";
import { useHost } from "./host.js";

type Step = { is: "saving" } | { is: "asking"; open: readonly string[] };

/** `start` is null where the app can't sign anybody out. */
export function useSignOut(): {
  start: (() => void) | null;
  dialog: ReactNode;
} {
  const { signOut } = useHost();
  const drafts = useDrafts();
  const [step, setStep] = useState<Step | null>(null);
  /** Goes up whenever somebody presses or closes it. */
  const count = useRef(0);
  if (!signOut) return { start: null, dialog: null };

  async function start() {
    const mine = ++count.current;
    setStep({ is: "saving" });
    const open = await drafts.saveAll();
    // Closed meanwhile, so the person stays.
    if (mine !== count.current) return;
    if (open.length > 0) return setStep({ is: "asking", open });
    setStep(null);
    await signOut?.();
  }
  const close = () => {
    count.current++;
    setStep(null);
  };
  const dialog = step && (
    <Dialog
      title={
        step.is === "saving"
          ? "Saving your words"
          : "Not all of it is saved. Sign out anyway?"
      }
      onClose={close}
    >
      {step.is === "saving" ? (
        <p role="status">Then you are signed out.</p>
      ) : (
        <>
          <ul className="grid list-disc gap-1.5 pl-5 wrap-anywhere">
            {step.open.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p className="mt-3">
            If you sign out, your words stay on this device for {DAYS_KEPT}{" "}
            days. Masthead shows them to nobody else, and offers them to you
            when you sign in here again. After that they are deleted.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button look="solid" onClick={close}>
              Stay signed in
            </Button>
            <Button
              onClick={() => {
                close();
                void signOut();
              }}
            >
              Sign out anyway
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
  return { start: () => void start(), dialog };
}
