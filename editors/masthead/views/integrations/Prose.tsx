/** A text of a module or a piece, with its addresses as links. */
import { linked } from "./guide.js";

export const Prose = ({ text }: { text: string }) => (
  <>
    {linked(text).map(({ text: words, href }, index) =>
      href === undefined ? (
        words
      ) : (
        <a
          key={index}
          className="mh-link wrap-anywhere"
          href={href}
          target="_blank"
          rel="noreferrer"
        >
          {words}
        </a>
      ),
    )}
  </>
);
