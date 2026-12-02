/**
 * Precision geometric brand mark for FACTORY Migration Suite.
 * Interlocking F-monogram with optical notch + target cutover node on a 24x24 grid.
 */
export function FactoryLogo({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="1" y="1" width="22" height="22" rx="6" fill="var(--accent)" />
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="21"
        rx="5.5"
        stroke="var(--on-accent)"
        strokeOpacity="0.14"
      />
      <path d="M6 6H18L16.2 9H9V18H6V6Z" fill="var(--on-accent)" />
      <path d="M10.75 11H16L14.4 13.75H10.75V11Z" fill="var(--on-accent)" />
      <circle cx="15.75" cy="16.4" r="1.65" fill="var(--on-accent)" fillOpacity="0.88" />
    </svg>
  );
}
