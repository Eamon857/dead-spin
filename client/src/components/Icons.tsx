/** Handcrafted crisp casino & revolver SVG icons (zero emoji dependency) */

export function CylinderMini({ bullets, size = 28 }: { bullets: number; size?: number }) {
  const holes = Array.from({ length: 6 }, (_, i) => {
    const angle = (i * 60 - 90) * (Math.PI / 180);
    return {
      cx: 24 + Math.cos(angle) * 12.5,
      cy: 24 + Math.sin(angle) * 12.5,
      loaded: i < bullets,
    };
  });
  const danger = bullets >= 4;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-label={`实弹 ${bullets} / 6`}
      style={{ flexShrink: 0 }}
    >
      <circle
        cx="24"
        cy="24"
        r="21"
        fill="#161c1d"
        stroke={danger ? '#ff355e' : '#c99848'}
        strokeWidth="2.4"
      />
      <circle cx="24" cy="24" r="4" fill="#3a4346" stroke="#859296" strokeWidth="1" />
      {holes.map((h, idx) => (
        <g key={idx}>
          <circle
            cx={h.cx}
            cy={h.cy}
            r="4.7"
            fill={h.loaded ? '#ff355e' : '#080b0b'}
            stroke={h.loaded ? '#ffbf69' : '#3a4647'}
            strokeWidth="1.2"
          />
          {h.loaded && <circle cx={h.cx} cy={h.cy} r="1.7" fill="#ffe4a3" />}
        </g>
      ))}
    </svg>
  );
}

export function ChipIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" fill="#d99a31" stroke="#ffebb8" strokeWidth="1.8" />
      <circle
        cx="12"
        cy="12"
        r="6"
        fill="#211608"
        stroke="#f0c264"
        strokeWidth="1.2"
        strokeDasharray="2.5 2"
      />
      <text x="12" y="15.2" textAnchor="middle" fill="#ffe8b0" fontSize="9" fontWeight="700">
        $
      </text>
    </svg>
  );
}

export function ShieldIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5 L19.5 5.5 V11.5 C19.5 16.4 16.3 20.1 12 21.5 C7.7 20.1 4.5 16.4 4.5 11.5 V5.5 L12 2.5 Z"
        fill="rgba(66,227,255,0.22)"
        stroke="#42e3ff"
        strokeWidth="1.9"
      />
      <path
        d="M9 12.2 L11.2 14.4 L15.5 9.8"
        stroke="#b9f5ff"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
