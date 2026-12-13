export function NexusLogo({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="28" height="28" rx="6" className="fill-indigo-600" />
      <path
        d="M9 22V10L16 17L23 10V22"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9" cy="10" r="1.75" className="fill-indigo-200" />
      <circle cx="23" cy="10" r="1.75" className="fill-indigo-200" />
      <circle cx="16" cy="17" r="2" fill="white" />
    </svg>
  );
}
