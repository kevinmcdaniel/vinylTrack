const TONES = [
  'bg-primary text-primary-text',
  'bg-accent-purple text-on-accent',
  'bg-accent-green text-on-accent',
];

/** One color per owner, from the id, so it survives a rename (#18). */
export function avatarTone(ownerId: string): string {
  let hash = 0;
  for (const ch of ownerId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length];
}

/** The owner's initial on their color. Owners can share a color, so always show the name beside it. */
export default function Avatar({ owner }: { owner: { id: string; name: string } }) {
  return (
    <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${avatarTone(owner.id)}`}>
      {(Array.from(owner.name.trim())[0] ?? '?').toUpperCase()}
    </span>
  );
}
