import { useId, type ChangeEvent, type HTMLInputAutoCompleteAttribute } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';

interface Props {
  label: string;
  hint?: string;
  error?: string;
  type?: 'text' | 'email' | 'url' | 'date' | 'datetime-local' | 'number';
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  autoComplete?: HTMLInputAutoCompleteAttribute;
  inputMode?: 'numeric' | 'email' | 'url';
  required?: boolean;
  min?: number | string;
  max?: number;
}

/** Labelled input with hint and inline error. Dates and numbers keep the phone's own picker. */
export function Field({
  label,
  hint,
  error,
  type = 'text',
  onChange,
  required,
  min,
  max,
  ...input
}: Props) {
  const id = useId();
  if (type === 'text' || type === 'email' || type === 'url') {
    return (
      <TextInput
        {...input}
        type={type}
        label={label}
        description={hint}
        aria-required={required}
        status={error ? { type: 'error', message: error } : undefined}
        onChange={(_value, e) => onChange(e)}
      />
    );
  }
  const describedBy =
    [hint ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      <input
        id={id}
        type={type}
        required={required}
        min={min}
        max={max}
        aria-invalid={!!error}
        aria-describedby={describedBy}
        onChange={onChange}
        {...input}
      />
      {error && (
        <p className="error" id={`${id}-err`}>
          {error}
        </p>
      )}
    </div>
  );
}
