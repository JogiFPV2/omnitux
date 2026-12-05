/** Znak OMNITUX: litera „O” przechodzaca w kursor terminala „_”, na kole w kolorze znaku motywu. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none" aria-hidden>
      <circle cx="32" cy="32" r="32" className="fill-brand" />
      <path d="M28 45.5A14 14 0 1 1 42 31.5M28 45.5H33" className="stroke-brand-on" strokeWidth="6" strokeLinecap="round" />
      <path d="M42 45.5H50" className="stroke-brand-on" strokeWidth="6" strokeLinecap="round" />
    </svg>
  )
}
