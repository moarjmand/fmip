/**
 * How sure a run must be (T-2501, D-662). With every further run one more
 * setting had its chance of looking better by luck, so the bar rises with the
 * count: 0.05 / (n · (n + 1)) adds up to 0.05 over runs without end.
 */

/** The chance of ever calling luck a gain, over every run there will be. */
const CHANCE = 0.05;

/** Standard errors a gain must clear at this run, whose error has this many weeks in it. */
export const barAt = (number: number, weeks: number): number =>
  studentAbove(CHANCE / (number * (number + 1)), Math.max(1, weeks - 1));

/** The point Student's distribution passes with this chance, by halving: a run asks once. */
export function studentAbove(chance: number, degrees: number): number {
  if (!(chance > 0 && chance <= 0.5) || !(degrees >= 1))
    throw new Error(`no point of ${chance} at ${degrees}`);
  let [low, high] = [0, 1];
  while (tail(high, degrees) > chance) high *= 2;
  for (let step = 0; step < 200 && high - low > 1e-13 * high; step += 1) {
    const middle = (low + high) / 2;
    if (tail(middle, degrees) > chance) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

const tail = (t: number, degrees: number): number =>
  incompleteBeta(degrees / (degrees + t * t), degrees / 2, 0.5) / 2;

/** The regularised incomplete beta function, by its continued fraction (Lentz). */
function incompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  // The fraction settles fast on this side only; the other is its mirror.
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log1p(-x),
  );
  let c = 1;
  let d = 1 / (1 - ((a + b) * x) / (a + 1));
  let value = d;
  for (let m = 1; m < 1000; m += 1) {
    const even = (m * (b - m) * x) / ((a + 2 * m - 1) * (a + 2 * m));
    d = 1 / (1 + even * d);
    c = 1 + even / c;
    value *= d * c;
    const odd = (-(a + m) * (a + b + m) * x) / ((a + 2 * m) * (a + 2 * m + 1));
    d = 1 / (1 + odd * d);
    c = 1 + odd / c;
    const change = d * c;
    value *= change;
    if (Math.abs(change - 1) < 1e-15) break;
  }
  return (front * value) / a;
}

/** The log of the gamma function, by Stirling's series from ten up. */
function logGamma(x: number): number {
  let shift = 0;
  let y = x;
  for (; y < 10; y += 1) shift -= Math.log(y);
  const z = 1 / (y * y);
  const series = (1 / 12 - z * (1 / 360 - z * (1 / 1260 - z * (1 / 1680 - z / 1188)))) / y;
  return shift + (y - 0.5) * Math.log(y) - y + Math.log(2 * Math.PI) / 2 + series;
}
