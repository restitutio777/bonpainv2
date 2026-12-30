// Single days the bakery is closed although its weekday is a sales day
// (public holidays). Shared by the order form (src/lib/pickup.ts) and
// /api/order. Longer closures go into the vacation banner in the studio.
export const CLOSED_DATES: readonly string[] = [
  '2027-01-01', // Nouvel an (Benjamin, 30.12.2026)
]
