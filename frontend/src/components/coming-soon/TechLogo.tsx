import React from "react";

interface TechLogoProps {
  className?: string;
}

export const TechLogo: React.FC<TechLogoProps> = ({ className }): React.ReactElement => {
  return (
    <svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
      <path
        d="M50 5L90 25V75L50 95L10 75V25L50 5Z"
        stroke="currentColor"
        strokeWidth="2"
        className="animate-[pulse_4s_ease-in-out_infinite]"
      />

      <path d="M50 20V50L75 65" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <circle cx="50" cy="50" r="4" fill="currentColor" />

      <path d="M25 35L50 50" stroke="currentColor" strokeWidth="4" strokeLinecap="round" className="opacity-60" />

      <circle cx="90" cy="25" r="2" fill="currentColor">
        <animate attributeName="opacity" values="1;0;1" dur="2s" repeatCount="indefinite" />
      </circle>
      <circle cx="10" cy="75" r="2" fill="currentColor">
        <animate attributeName="opacity" values="1;0;1" dur="2s" repeatCount="indefinite" begin="1s" />
      </circle>
    </svg>
  );
};
