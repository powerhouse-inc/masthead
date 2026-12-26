/** What went wrong, and what to do about it. Read out when it comes. */
import { Prose } from "./Prose.js";

export const Trouble = ({ text }: { text: string | null }) => (
  <div role="alert" className="empty:-mt-4">
    {text !== null && (
      <p className="mh-notes font-semibold text-mh-red" data-look="red">
        <span>
          <Prose text={text} />
        </span>
      </p>
    )}
  </div>
);
