/**
 * Native form fields with programmatic label, description and error association.
 *
 * - The `<label>` is the stable accessible name; it must not change with the field state.
 * - `description` and `error` are linked through `aria-describedby` (description first).
 * - `error` sets `aria-invalid="true"`. Render the error only while it applies; moving focus to
 *   the field after a failed submit is the caller's decision (pass `ref`).
 */
import { useId, type InputHTMLAttributes, type ReactElement, type ReactNode, type Ref, type SelectHTMLAttributes } from "react";
import { joinClasses } from "./messages";

interface FieldTextProps {
  readonly label: ReactNode;
  readonly description?: ReactNode;
  /** Error text, or `null`/omitted when the value is valid. */
  readonly error?: string | null;
  /** Explicit control ID; generated with `useId` when omitted. */
  readonly id?: string;
  readonly className?: string;
}

type ManagedInputAttributes = "type" | "id" | "className" | "aria-describedby" | "aria-invalid" | "children";

export type CheckboxFieldProps = FieldTextProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, ManagedInputAttributes> & { readonly ref?: Ref<HTMLInputElement> };

export function CheckboxField({ label, description, error, id, className, ref, ...input }: CheckboxFieldProps): ReactElement {
  const ids = useFieldIds(id, description, error);
  return (
    <div className={joinClasses("a11y-field a11y-field--checkbox", className)}>
      <div className="a11y-field__row">
        <input
          {...input}
          ref={ref}
          id={ids.control}
          type="checkbox"
          aria-invalid={ids.invalid ? true : undefined}
          aria-describedby={ids.describedBy}
        />
        <label htmlFor={ids.control}>{label}</label>
      </div>
      <FieldMessages ids={ids} description={description} error={error} />
    </div>
  );
}

export type NumberFieldProps = FieldTextProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, ManagedInputAttributes> & { readonly ref?: Ref<HTMLInputElement> };

/** A native `<input type="number">`; `min`, `max` and `step` pass through for native validation hints. */
export function NumberField({ label, description, error, id, className, ref, ...input }: NumberFieldProps): ReactElement {
  const ids = useFieldIds(id, description, error);
  return (
    <div className={joinClasses("a11y-field", className)}>
      <label htmlFor={ids.control}>{label}</label>
      <FieldMessages ids={ids} description={description} error={null} />
      <input
        {...input}
        ref={ref}
        id={ids.control}
        type="number"
        aria-invalid={ids.invalid ? true : undefined}
        aria-describedby={ids.describedBy}
      />
      <FieldMessages ids={ids} description={null} error={error} />
    </div>
  );
}

export type TextFieldProps = FieldTextProps &
  Omit<InputHTMLAttributes<HTMLInputElement>, ManagedInputAttributes> & {
    /** Single-line text types only; use the dedicated fields for checkboxes and numbers. */
    readonly type?: "text" | "password" | "email" | "url" | "search";
    readonly ref?: Ref<HTMLInputElement>;
  };

/** A native single-line `<input>` with the same label, description and error wiring as the other fields. */
export function TextField({ label, description, error, id, className, ref, type = "text", ...input }: TextFieldProps): ReactElement {
  const ids = useFieldIds(id, description, error);
  return (
    <div className={joinClasses("a11y-field", className)}>
      <label htmlFor={ids.control}>{label}</label>
      <FieldMessages ids={ids} description={description} error={null} />
      <input
        {...input}
        ref={ref}
        id={ids.control}
        type={type}
        aria-invalid={ids.invalid ? true : undefined}
        aria-describedby={ids.describedBy}
      />
      <FieldMessages ids={ids} description={null} error={error} />
    </div>
  );
}

export interface SelectOption {
  readonly value: string;
  readonly label: string;
}

export type SelectFieldProps = FieldTextProps &
  Omit<SelectHTMLAttributes<HTMLSelectElement>, Exclude<ManagedInputAttributes, "type">> & {
    readonly options: readonly SelectOption[];
    readonly ref?: Ref<HTMLSelectElement>;
  };

export function SelectField({ label, description, error, id, className, options, ref, ...select }: SelectFieldProps): ReactElement {
  const ids = useFieldIds(id, description, error);
  return (
    <div className={joinClasses("a11y-field", className)}>
      <label htmlFor={ids.control}>{label}</label>
      <FieldMessages ids={ids} description={description} error={null} />
      <select
        {...select}
        ref={ref}
        id={ids.control}
        aria-invalid={ids.invalid ? true : undefined}
        aria-describedby={ids.describedBy}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <FieldMessages ids={ids} description={null} error={error} />
    </div>
  );
}

interface FieldIds {
  readonly control: string;
  readonly description: string;
  readonly error: string;
  readonly describedBy: string | undefined;
  readonly invalid: boolean;
}

function useFieldIds(explicitId: string | undefined, description: ReactNode, error: string | null | undefined): FieldIds {
  const generated = useId();
  const control = explicitId ?? `${generated}-control`;
  const hasDescription = description !== undefined && description !== null && description !== "";
  const invalid = error !== undefined && error !== null && error !== "";
  const descriptionId = `${control}-description`;
  const errorId = `${control}-error`;
  const describedBy = [hasDescription ? descriptionId : null, invalid ? errorId : null].filter((value) => value !== null).join(" ");
  return { control, description: descriptionId, error: errorId, describedBy: describedBy === "" ? undefined : describedBy, invalid };
}

function FieldMessages({
  ids,
  description,
  error,
}: {
  readonly ids: FieldIds;
  readonly description: ReactNode;
  readonly error: string | null | undefined;
}): ReactElement | null {
  const showDescription = description !== undefined && description !== null && description !== "";
  const showError = error !== undefined && error !== null && error !== "";
  if (!showDescription && !showError) return null;
  return (
    <>
      {showDescription ? (
        <p id={ids.description} className="a11y-field__description">
          {description}
        </p>
      ) : null}
      {showError ? (
        <p id={ids.error} className="a11y-field__error">
          {error}
        </p>
      ) : null}
    </>
  );
}
