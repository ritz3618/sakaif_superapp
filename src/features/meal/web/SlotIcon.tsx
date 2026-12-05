/** 食事区分の帯のアイコン(自前の簡単な図形。ほかのアプリの画像は使わない) */
import type { SlotId } from "../shared/types";

export function SlotIcon({ slot }: { slot: SlotId }) {
  const common = { width: 22, height: 22, viewBox: "0 0 24 24", "aria-hidden": true, className: "meal-slot__icon" } as const;
  switch (slot) {
    case "breakfast":
      // 日の出
      return (
        <svg {...common}>
          <path d="M4 17h16M7 17a5 5 0 0 1 10 0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M12 6v3M5.5 10.5l2 2M18.5 10.5l-2 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case "lunch":
      // 太陽
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" fill="currentColor" />
          <path
            d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case "dinner":
      // 月
      return (
        <svg {...common}>
          <path d="M19 15.5A7.5 7.5 0 0 1 8.5 5a7.5 7.5 0 1 0 10.5 10.5Z" fill="currentColor" />
        </svg>
      );
    default:
      // 間食(カップ)
      return (
        <svg {...common}>
          <path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5Z" fill="currentColor" />
          <path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16" fill="none" stroke="currentColor" strokeWidth="2" />
          <path d="M8 3.5c0 1.5 1.5 1.5 1.5 3M12 3.5c0 1.5 1.5 1.5 1.5 3" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
}
