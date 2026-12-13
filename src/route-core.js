// Pure routing logic for walking routes. Must stay DOM-free (imported by Node tests and scripts/).

// Cost multiplier per metre, by path class.
export const COST = { footway: 1, steps: 1.2, minor: 1.15, track: 1.2, tertiary: 1.4, secondary: 1.6 };
