export default function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed border-border-strong p-6 text-center text-sm text-text-muted">{children}</p>;
}
