/**
 * Architectural precision mark for FACTORY Migration Control Plane.
 * Crisp square instrument frame with machined F-stem and signal vermilion calibration node.
 */
export function FactoryLogo({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect
        x="1"
        y="1"
        width="22"
        height="22"
        rx="3"
        fill="var(--btn-primary-bg)"
      />
      <path d="M6.5 6.5H17.5V9.25H9.5V11.75H15.25V14.25H9.5V17.5H6.5V6.5Z" fill="var(--btn-primary-ink)" />
      <rect x="14.75" y="14.75" width="3" height="3" rx="0.5" fill="var(--vermilion)" />
    </svg>
  );
}
