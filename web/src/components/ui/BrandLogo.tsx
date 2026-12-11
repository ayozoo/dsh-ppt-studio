export function BrandLogo({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <div
      className={`relative shrink-0 rounded-[11px] shadow-[0_4px_14px_rgba(37,99,235,0.28),inset_0_1px_0_rgba(255,255,255,0.45)] overflow-hidden ${className}`}
      aria-hidden="true"
    >
      <svg aria-hidden="true" viewBox="0 0 40 40" fill="none" className="w-full h-full block">
        <defs>
          <linearGradient id="dshLogoBg" x1="2" y1="2" x2="38" y2="38" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1e3a8a" />
            <stop offset="52%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
          <radialGradient id="dshLogoGlow" cx="28%" cy="18%" r="65%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="dshSlideFront" x1="9" y1="13" x2="29" y2="29" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#dbeafe" stopOpacity="0.82" />
          </linearGradient>
        </defs>

        {/* Base squircle gradient */}
        <rect width="40" height="40" rx="11" fill="url(#dshLogoBg)" />
        <rect width="40" height="40" rx="11" fill="url(#dshLogoGlow)" />
        <rect
          x="0.75"
          y="0.75"
          width="38.5"
          height="38.5"
          rx="10.25"
          stroke="rgba(255,255,255,0.34)"
          strokeWidth="1.5"
        />

        {/* Back layered translucent 16:9 slide card */}
        <rect
          x="12"
          y="10.5"
          width="19.5"
          height="13.5"
          rx="3"
          fill="rgba(255,255,255,0.22)"
          stroke="rgba(255,255,255,0.45)"
          strokeWidth="1"
        />

        {/* Front crisp 16:9 glass slide frame */}
        <rect
          x="8.5"
          y="15"
          width="20.5"
          height="14.5"
          rx="3.2"
          fill="url(#dshSlideFront)"
        />

        {/* Subtle editorial layout bars inside front slide */}
        <rect x="11.5" y="18.2" width="9.5" height="2.2" rx="1.1" fill="#1d4ed8" />
        <rect x="11.5" y="22.1" width="6.2" height="1.8" rx="0.9" fill="#60a5fa" />
        <rect x="11.5" y="25.2" width="14" height="1.6" rx="0.8" fill="#93c5fd" />
        <circle cx="24.2" cy="21" r="2.4" fill="#38bdf8" opacity="0.9" />

        {/* Optical prism 4-point spark star */}
        <path
          d="M30.5 7.2L31.45 9.85L34.1 10.8L31.45 11.75L30.5 14.4L29.55 11.75L26.9 10.8L29.55 9.85L30.5 7.2Z"
          fill="#ffffff"
        />
      </svg>
    </div>
  )
}
