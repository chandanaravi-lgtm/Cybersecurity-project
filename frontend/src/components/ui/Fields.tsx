import { useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface BaseProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
}

export function TextField({ label, error, hint, required, className = '', id, ...rest }: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId();
  const fid = id ?? auto;
  const describedBy = [hint ? `${fid}-hint` : '', error ? `${fid}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={className}>
      <label htmlFor={fid} className="label">
        {label}
        {required && <span className="ml-0.5 text-out-fail" aria-hidden>*</span>}
      </label>
      <input id={fid} required={required} aria-invalid={!!error} aria-describedby={describedBy} className={`field ${error ? 'field-invalid' : ''}`} {...rest} />
      {hint && !error && <p id={`${fid}-hint`} className="mt-1.5 text-xs text-fg-subtle">{hint}</p>}
      {error && <p id={`${fid}-err`} role="alert" className="mt-1.5 text-xs text-out-fail">{error}</p>}
    </div>
  );
}

export function PasswordField(props: BaseProps & InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  const { label, error, hint, required, className = '', id, ...rest } = props;
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={className}>
      <label htmlFor={fid} className="label">
        {label}
        {required && <span className="ml-0.5 text-out-fail" aria-hidden>*</span>}
      </label>
      <div className="relative">
        <input
          id={fid}
          type={show ? 'text' : 'password'}
          required={required}
          aria-invalid={!!error}
          aria-describedby={error ? `${fid}-err` : hint ? `${fid}-hint` : undefined}
          className={`field pr-11 ${error ? 'field-invalid' : ''}`}
          {...rest}
        />
        <button
          type="button"
          onClick={() => setShow((s) => !s)}
          className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-fg-subtle hover:text-fg"
          aria-label={show ? 'Hide password' : 'Show password'}
          aria-pressed={show}
        >
          {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
      {hint && !error && <p id={`${fid}-hint`} className="mt-1.5 text-xs text-fg-subtle">{hint}</p>}
      {error && <p id={`${fid}-err`} role="alert" className="mt-1.5 text-xs text-out-fail">{error}</p>}
    </div>
  );
}

export function SelectField({ label, error, hint, required, className = '', id, children, ...rest }: BaseProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const auto = useId();
  const fid = id ?? auto;
  return (
    <div className={className}>
      <label htmlFor={fid} className="label">
        {label}
        {required && <span className="ml-0.5 text-out-fail" aria-hidden>*</span>}
      </label>
      <select id={fid} required={required} aria-invalid={!!error} className={`field ${error ? 'field-invalid' : ''}`} {...rest}>
        {children}
      </select>
      {hint && !error && <p className="mt-1.5 text-xs text-fg-subtle">{hint}</p>}
      {error && <p role="alert" className="mt-1.5 text-xs text-out-fail">{error}</p>}
    </div>
  );
}
