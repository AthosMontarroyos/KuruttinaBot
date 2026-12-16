type SegmentedControlSize = 'md' | 'sm';

type SegmentedControlProps<T extends string> = {
  /** Nome do grupo para tecnologia assistiva ("Evento"). */
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  /** `md` (36px) para abas de formulário; `sm` (32px) para abas de um editor ou filtros, como o período da visão geral. */
  size?: SegmentedControlSize;
};

const groupSize: Record<SegmentedControlSize, string> = {
  md: 'gap-1 rounded-[12px] p-1',
  sm: 'gap-0.5 rounded-[10px] p-[3px]',
};

const buttonSize: Record<SegmentedControlSize, string> = {
  md: 'min-h-9 px-5 text-sm',
  sm: 'min-h-8 px-3 text-[13px]',
};

/** Escolha de uma opção entre poucas (abas de um mesmo formulário), em botões lado a lado dentro de uma pílula. */
function SegmentedControl<T extends string>({ label, options, value, onChange, size = 'md' }: SegmentedControlProps<T>) {
  return (
    <div className={`inline-flex self-start border border-border bg-surface ${groupSize[size]}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={`rounded-[8px] border-0 font-semibold transition-colors motion-reduce:transition-none ${buttonSize[size]} ${value === option.value ? 'bg-accent-soft text-accent-fg' : 'bg-transparent text-muted hover:text-text'}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export { SegmentedControl };
