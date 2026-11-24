// The WooDoo wordmark (docs/design.md 5): own geometric mark in --primary, name in Inter 600.
export function Wordmark({ name }: { name: string }) {
  return (
    <div className="flex items-center gap-2 text-foreground">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="size-7 text-primary">
        <rect x="2" y="2" width="20" height="20" rx="6" fill="currentColor" />
        <path
          d="M6.5 8l2.25 8 2.25-6 2.25 6 2.25-8"
          fill="none"
          stroke="var(--primary-foreground)"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="text-xl font-semibold tracking-[-0.01em]">{name}</span>
    </div>
  );
}
