/** One bit per button in the per-frame input mask. */
export const INPUT = {
  LEFT: 1 << 0,
  RIGHT: 1 << 1,
  JUMP: 1 << 2,
  DASH: 1 << 3,
} as const;

export const EMPTY_INPUT = 0;

export function hasInput(input: number, button: number): boolean {
  return (input & button) !== 0;
}
