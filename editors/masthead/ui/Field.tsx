import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";

interface Shared {
  label: string;
  /** Reads the label out without showing it. */
  hideLabel?: boolean;
  hint?: ReactNode;
  /** What is wrong and what to do. It is read out when it comes. */
  error?: string | null;
}

export type FieldProps = Shared &
  (
    | ({ as?: "input" } & InputHTMLAttributes<HTMLInputElement>)
    | ({ as: "textarea" } & TextareaHTMLAttributes<HTMLTextAreaElement>)
    | ({ as: "select" } & SelectHTMLAttributes<HTMLSelectElement>)
  );

/** A label, something to fill in, a hint and what is wrong with it. */
export function Field({ label, hideLabel, hint, error, ...rest }: FieldProps) {
  const id = useId();
  const hintId = `${id}hint`;
  const errorId = `${id}error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean);
  const shared = {
    id,
    className: "mh-field",
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy.join(" ") || undefined,
  };
  return (
    <div className="min-w-0 flex-1">
      <label className={hideLabel ? "sr-only" : "mh-label"} htmlFor={id}>
        {label}
      </label>
      {controlOf(rest, shared)}
      {hint && (
        <p id={hintId} className="mt-1 text-mh-sm text-mh-ink-soft">
          {hint}
        </p>
      )}
      <p
        id={errorId}
        role="alert"
        className="text-mh-sm font-semibold text-mh-red not-empty:mt-1.5"
      >
        {error}
      </p>
    </div>
  );
}

function controlOf(props: Omit<FieldProps, keyof Shared>, shared: object) {
  const { as, ...rest } = props as FieldProps;
  if (as === "textarea") {
    return (
      <textarea
        rows={3}
        {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)}
        {...shared}
      />
    );
  }
  if (as === "select") {
    return (
      <select
        {...(rest as SelectHTMLAttributes<HTMLSelectElement>)}
        {...shared}
      />
    );
  }
  return (
    <input {...(rest as InputHTMLAttributes<HTMLInputElement>)} {...shared} />
  );
}
