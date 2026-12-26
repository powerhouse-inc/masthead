/** One more question before something that can't be taken back. */
import type { ReactNode } from "react";
import { Button, Dialog } from "../../ui/index.js";

export interface Question {
  title: string;
  says: ReactNode;
  /** What the button says. */
  yes: string;
  act: () => void;
}

export const Sure = ({
  question: { title, says, yes, act },
  onClose,
}: {
  question: Question;
  onClose: () => void;
}) => (
  <Dialog title={title} onClose={onClose}>
    <div className="grid gap-2">{says}</div>
    <div className="mt-5 flex flex-wrap gap-2">
      <Button
        look="solid"
        onClick={() => {
          onClose();
          act();
        }}
      >
        {yes}
      </Button>
      <Button onClick={onClose}>Not now</Button>
    </div>
  </Dialog>
);
