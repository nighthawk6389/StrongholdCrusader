/** A row of choices, one of them picked. */
export function Choice<K extends string>({
  options,
  value,
  onPick,
  className = '',
  label,
}: {
  options: readonly { key: K; name: string; sub?: string }[];
  value: K | null;
  onPick: (k: K) => void;
  className?: string;
  label?: string;
}) {
  return (
    <div className={`segmented ${className}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.key} type="button" className={`seg ${value === o.key ? 'active' : ''}`} aria-pressed={value === o.key} onClick={() => onPick(o.key)}>
          {o.name}
          {o.sub && <span className="seg-sub">{o.sub}</span>}
        </button>
      ))}
    </div>
  );
}
