// The three spot illustrations from the approved songbook.
export function ShelfArt({ index }: { index: number }) {
  const art = index % 3
  return (
    <svg
      className="sb-art"
      style={{ background: ['#ff8299', '#49dab3', '#a49cff'][art] }}
      width="55"
      height="55"
      viewBox="0 0 64 64"
      aria-hidden="true"
    >
      {art === 0 && (
        <>
          <g transform="rotate(24 32 32)">
            <path d="M21 25Q20 20 25 20H39Q44 20 42 25L36 46H26Z" fill="#f9f1ff" />
            <circle cx="31" cy="54" r="5" fill="#f9f1ff" />
            <circle cx="32" cy="19" r="14" fill="#e02b63" />
            <path d="M21 17Q24 9 32 9" stroke="#fff1ee" strokeWidth="4" fill="none" strokeLinecap="round" />
            <path d="M18 20H46" stroke="#6f184c" strokeWidth="3" />
          </g>
          <path d="M12 7L14 13L20 15L14 17L12 23L10 17L4 15L10 13Z" fill="#fff9dd" />
        </>
      )}
      {art === 1 && (
        <g transform="rotate(-14 32 32)">
          <path
            d="M20 43V17L50 13V39M20 24L50 20"
            stroke="#262343"
            fill="none"
            strokeLinecap="round"
            strokeWidth="5"
          />
          <ellipse cx="13" cy="44" rx="10" ry="8" fill="#262343" />
          <ellipse cx="43" cy="40" rx="10" ry="8" fill="#262343" />
          <path d="M9 42L14 40M39 38L44 36" stroke="#fff2da" strokeWidth="2.5" strokeLinecap="round" />
        </g>
      )}
      {art === 2 && (
        <>
          <path
            d="M30 4L37 17L51 9L48 24L62 29L49 36L55 52L39 47L32 61L26 46L10 54L14 39L1 31L16 25L11 10L25 17Z"
            fill="#fff3a7"
          />
          <g
            transform="rotate(-12 32 32)"
            stroke="#272143"
            strokeWidth="3.1"
            fill="none"
            strokeLinecap="round"
          >
            <path d="M24 28V31M38 28V31M26 36Q32 44 38 36" />
          </g>
        </>
      )}
    </svg>
  )
}
