// The DH mark: three houses of different heights, the middle one in amber.
// The side houses take the surrounding text color, so it works on dark and light.
export function BrandMark({ className = "mark" }: { className?: string }) {
  return (
    <svg className={className} viewBox="8 11 48 48" aria-hidden="true">
      <path d="M10 54V34l6-6 6 6v20z" fill="currentColor" />
      <path d="M26 54V24l6-7 6 7v30z" fill="#EFB13B" />
      <path d="M42 54V30l6-6 6 6v24z" fill="currentColor" />
    </svg>
  );
}
