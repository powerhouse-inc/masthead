import { useState, type ReactNode } from "react";
import { Field } from "./Field.js";

/** Password managers and the browser's own memory are asked to stay out. */
export const FORGET = {
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
  "data-1p-ignore": true,
  "data-lpignore": "true",
  "data-bwignore": true,
} as const;

export interface SecretFieldProps {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  autoFocus?: boolean;
  onChange: (value: string) => void;
}

/**
 * For what is typed once and never shown again. It keeps its text to itself:
 * with a `value`, React would also write it into the page's markup, where an
 * extension that copies pages finds it. To empty it, give it another `key`.
 */
export function SecretField({ onChange, ...rest }: SecretFieldProps) {
  const [isShown, setShown] = useState(false);
  const [hasText, setHasText] = useState(false);
  return (
    <div className="mh-secret">
      <Field
        {...FORGET}
        {...rest}
        type={isShown ? "text" : "password"}
        // Keeps a browser from filling in one that it knows.
        autoComplete="new-password"
        onChange={({ target }) => {
          setHasText(target.value !== "");
          onChange(target.value);
        }}
      />
      {hasText && (
        <button
          type="button"
          className="mh-reveal"
          aria-pressed={isShown}
          aria-label={`Show the ${rest.label}`}
          onClick={() => setShown(!isShown)}
        >
          {isShown ? "Hide" : "Show"}
        </button>
      )}
    </div>
  );
}
