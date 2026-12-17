export function Logo({ light = false }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill={light ? '#FFFFFF' : '#14192B'} />
        <path d="M7 11.5 16 18l9-6.5M7 11.5V21a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9.5M7 11.5A2 2 0 0 1 9 9.5h14a2 2 0 0 1 2 2" fill="none" stroke={light ? '#14192B' : '#fff'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="25" cy="9" r="4" fill="#3150F5" stroke={light ? '#FFFFFF' : '#14192B'} strokeWidth="2" />
      </svg>
      <span className="font-display text-lg font-bold tracking-tight">ReachInbox</span>
    </span>
  );
}
