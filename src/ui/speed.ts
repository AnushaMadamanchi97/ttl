export type Speed = "slow" | "normal" | "fast";

// Also doubles as each dot's travel duration for the hop it's animating,
// so a dot finishes its glide exactly as the next tick resolves it.
export const TICK_INTERVAL_MS: Record<Speed, number> = {
  slow: 1200,
  normal: 600,
  fast: 250,
};
