const KOBO_RE = /^\d+(\.\d{1,2})?$/;

function toKobo(amount: string): bigint {
  if (!KOBO_RE.test(amount)) {
    throw new Error(`Invalid money amount: ${amount}`);
  }
  const [whole, fraction = ''] = amount.split('.');
  const fractionPadded = (fraction + '00').slice(0, 2);
  return BigInt(whole) * 100n + BigInt(fractionPadded);
}

function fromKobo(kobo: bigint): string {
  if (kobo < 0n) {
    throw new Error('Negative money amount');
  }
  const whole = kobo / 100n;
  const fraction = (kobo % 100n).toString().padStart(2, '0');
  return `${whole}.${fraction}`;
}

export function addMoney(a: string, b: string): string {
  return fromKobo(toKobo(a) + toKobo(b));
}

export function subtractMoney(a: string, b: string): string {
  const result = toKobo(a) - toKobo(b);
  if (result < 0n) {
    throw new Error('Money result would be negative');
  }
  return fromKobo(result);
}

export function compareMoney(a: string, b: string): -1 | 0 | 1 {
  const ka = toKobo(a);
  const kb = toKobo(b);
  if (ka < kb) return -1;
  if (ka > kb) return 1;
  return 0;
}

export function isZero(amount: string): boolean {
  return toKobo(amount) === 0n;
}
