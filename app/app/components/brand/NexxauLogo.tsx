// Nexxau brand mark ("lock + target"): two square L-brackets locking into a frame
// around a focus block. Source of truth for the logo in the app — the PNG/ICO
// files in /public were rendered from these same shapes.

type Tone = 'color' | 'onDark' | 'white';

const FILLS: Record<Tone, [string, string, string]> = {
  // [top-left bracket, bottom-right bracket, center block]
  color: ['#2f63e8', '#1d3fa8', '#2f63e8'],
  onDark: ['#6b93ff', '#2f63e8', '#6b93ff'],
  white: ['#ffffff', '#a9c1ff', '#ffffff'],
};

export function NexxauMark({
  size = 28,
  tone = 'onDark',
  className,
}: {
  size?: number;
  tone?: Tone;
  className?: string;
}) {
  const [a, b, c] = FILLS[tone];
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <polygon points="6,6 30,6 30,14 14,14 14,30 6,30" fill={a} />
      <polygon points="42,42 18,42 18,34 34,34 34,18 42,18" fill={b} />
      <rect x="20" y="20" width="8" height="8" fill={c} />
    </svg>
  );
}

/** Blue app-icon tile with the white mark inside. */
export function NexxauTile({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <span
      className={className}
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.19),
        background: '#2f63e8',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <NexxauMark size={Math.round(size * 0.66)} tone="white" />
    </span>
  );
}

export function NexxauWordmark({
  className = '',
  color = '#ffffff',
  fontSize = 20,
}: {
  className?: string;
  color?: string;
  fontSize?: number;
}) {
  return (
    <span
      className={className}
      style={{
        fontFamily: 'var(--font-archivo), Inter, Arial, sans-serif',
        fontWeight: 800,
        letterSpacing: '0.06em',
        fontSize,
        lineHeight: 1,
        color,
      }}
    >
      NEXXAU
    </span>
  );
}

/** Mark + wordmark lockup. `dark` = on a dark background (default). */
export default function NexxauLogo({
  dark = true,
  size = 28,
  className = '',
}: {
  dark?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center ${className}`} style={{ gap: Math.round(size * 0.36) }}>
      <NexxauMark size={size} tone={dark ? 'onDark' : 'color'} />
      <NexxauWordmark color={dark ? '#ffffff' : '#0f172a'} fontSize={Math.round(size * 0.72)} />
    </span>
  );
}
