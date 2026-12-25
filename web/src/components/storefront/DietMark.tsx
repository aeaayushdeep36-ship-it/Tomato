interface DietMarkProps {
  isVeg: boolean;
  size?: number;
}

export function DietMark({ isVeg, size = 14 }: DietMarkProps) {
  const color = isVeg ? '#245434' : '#C93118';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      role="img"
      aria-label={isVeg ? 'Vegetarian' : 'Non-vegetarian'}
      style={{ flexShrink: 0, display: 'inline-block' }}
    >
      <rect
        x="1"
        y="1"
        width="14"
        height="14"
        rx="1.5"
        fill="#FFFDF9"
        stroke={color}
        strokeWidth="1.5"
      />
      {isVeg ? (
        <circle cx="8" cy="8" r="3.6" fill={color} />
      ) : (
        <polygon points="8,4 12,11.5 4,11.5" fill={color} />
      )}
    </svg>
  );
}
