const SUCCESS = 'bg-success-bg text-accent-green';
const WARN = 'bg-warn-bg text-warn-text';
const DANGER = 'bg-danger-bg text-danger-text';

/** Goldmine grade to tint (docs/design-system.md, State mappings). */
const TONES = new Map([
  ['M', SUCCESS], ['NM', SUCCESS],
  ['VG+', 'bg-primary-bg text-primary'],
  ['VG', WARN], ['VG-', WARN], ['G+', WARN], ['G', WARN],
  ['F', DANGER], ['P', DANGER],
]);

/** A copy's condition. The field is free text, so an unknown grade stays neutral. */
export default function ConditionTag({ condition }: { condition: string }) {
  const tone = TONES.get(condition.trim().toUpperCase()) ?? 'bg-bg text-text-muted';
  return <span className={`shrink-0 rounded-[5px] px-1.5 py-0.5 font-mono text-xs font-semibold ${tone}`}>{condition}</span>;
}
