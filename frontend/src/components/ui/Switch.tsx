export function Switch({ checked, onChange, label, description, disabled = false, id }: {
  checked: boolean; onChange: (value: boolean) => void; label: string; description?: string; disabled?: boolean; id: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {description && <p id={`${id}-desc`} className="mt-0.5 text-xs text-fg-subtle">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={description ? `${id}-desc` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          checked ? 'border-out-pass/50 bg-out-pass/25' : 'border-line bg-ink-700'}`}
      >
        <span className="sr-only">{checked ? 'On' : 'Off'}</span>
        <span aria-hidden className={`inline-block h-5 w-5 rounded-full shadow transition-transform ${checked ? 'translate-x-6 bg-out-pass' : 'translate-x-1 bg-fg-subtle'}`} />
      </button>
    </div>
  );
}
