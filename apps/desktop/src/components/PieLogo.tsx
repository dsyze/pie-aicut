import { useId } from "react";

interface PieLogoProps {
  className?: string;
}

export function PieLogo({ className = "h-6 w-6" }: PieLogoProps) {
  const uid = useId();
  const stemId = `${uid}-stem`;
  const starId = `${uid}-star`;

  return (
    <svg
      viewBox="0 0 256 256"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={starId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="52%" stopColor="#8E6BFF" />
          <stop offset="100%" stopColor="#EB6A9A" />
        </linearGradient>
        <linearGradient id={stemId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="55%" stopColor="#8E6BFF" />
          <stop offset="100%" stopColor="#EB6A9A" />
        </linearGradient>
      </defs>
      <rect x="54" y="28" width="42" height="200" rx="21" fill={`url(#${stemId})`} />
      <path d="M96 104L96 28A76 76 0 0 1 161.82 66Z" fill="#E9A04B" />
      <path d="M96 104L96 42A62 62 0 0 1 149.69 73Z" fill="#FFD45E" />
      <path d="M107 104L172.82 66A76 76 0 0 1 172.82 142Z" fill="#E9A04B" />
      <path d="M107 104L160.69 73A62 62 0 0 1 160.69 135Z" fill="#FFE494" />
      <path d="M96 104L161.82 142A76 76 0 0 1 96 180Z" fill="#E9A04B" />
      <path d="M96 104L149.69 135A62 62 0 0 1 96 166Z" fill="#FFB326" />
      <circle cx="117.2" cy="70.08" r="8" fill="#E2483D" />
      <circle cx="147" cy="104" r="8" fill="#E2483D" />
      <circle cx="117.2" cy="137.92" r="8" fill="#E2483D" />
      <path
        d="M178 163C178 187.18 184.82 194 209 194C184.82 194 178 200.82 178 225C178 200.82 171.18 194 147 194C171.18 194 178 187.18 178 163Z"
        fill={`url(#${starId})`}
      />
      <path
        d="M212 142C212 149.8 214.2 152 222 152C214.2 152 212 154.2 212 162C212 154.2 209.8 152 202 152C209.8 152 212 149.8 212 142Z"
        fill={`url(#${starId})`}
        opacity="0.88"
      />
    </svg>
  );
}
