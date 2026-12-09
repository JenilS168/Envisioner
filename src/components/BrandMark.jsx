import React from 'react';

/**
 * BrandMark — Precision geometric isometric architectural mark for Envisioner.
 * Adapts automatically between Carbon Jade (Dark) and Atelier Vellum (Light).
 */
export default function BrandMark({ size = 28, className = '' }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="10" fill="var(--brand-tile-bg, #131618)" />
      <rect
        x="1.5"
        y="1.5"
        width="61"
        height="61"
        rx="8.5"
        stroke="var(--brand-tile-border, rgba(47, 196, 151, 0.35))"
        strokeWidth="1.5"
      />
      <path
        d="M32 12L50 22.5V43.5L32 54L14 43.5V22.5L32 12Z"
        stroke="var(--accent-primary, #2FC497)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M32 12V33M32 33L50 22.5M32 33L14 22.5"
        stroke="var(--accent-primary, #2FC497)"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.9"
      />
      <path
        d="M32 33V54"
        stroke="var(--text-primary, #E3E7E6)"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.88"
      />
      <circle cx="32" cy="33" r="2.6" fill="var(--text-primary, #E3E7E6)" />
    </svg>
  );
}
