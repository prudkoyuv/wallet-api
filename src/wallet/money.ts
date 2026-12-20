export type DecimalInput =
  | string
  | number
  | {
      toFixed(fractionDigits?: number): string;
    };

export class InvalidAmountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAmountError';
  }
}

/**
 * Largest single transaction accepted by the API: 1,000,000,000,000.00.
 * It fits comfortably into NUMERIC(18, 2) and keeps cent arithmetic inside
 * JavaScript's safe integer range.
 */
export const MAX_AMOUNT_CENTS = 100_000_000_000_000n;

function parseDecimalStringToCents(raw: string): bigint {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(raw.trim());
  if (!match) {
    throw new InvalidAmountError(`Unsupported decimal value: ${raw}`);
  }

  const [, sign, wholePart, fractionPart = ''] = match;
  const fraction = fractionPart.padEnd(2, '0');
  if (/[1-9]/.test(fractionPart.slice(2)) || fraction.length > 2) {
    throw new InvalidAmountError('Amount must have at most two decimal places');
  }

  const cents = BigInt(wholePart) * 100n + BigInt(fraction);
  return sign === '-' ? -cents : cents;
}

export function decimalToCents(value: DecimalInput): bigint {
  if (typeof value === 'string') {
    return parseDecimalStringToCents(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new InvalidAmountError('Amount must be a finite number');
    }
    return parseDecimalStringToCents(value.toFixed(2));
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof value.toFixed === 'function'
  ) {
    return parseDecimalStringToCents(value.toFixed(2));
  }
  throw new InvalidAmountError('Unsupported decimal value');
}

/**
 * Validates a GraphQL Float amount and returns exact integer cents.
 */
export function parseAmountToCents(amount: number): bigint {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new InvalidAmountError('Amount must be a finite number');
  }
  if (amount <= 0) {
    throw new InvalidAmountError('Amount must be greater than zero');
  }
  if (amount > Number(MAX_AMOUNT_CENTS) / 100) {
    throw new InvalidAmountError('Amount exceeds the maximum allowed value');
  }

  const cents = BigInt(Math.round(amount * 100));
  if (cents <= 0n) {
    throw new InvalidAmountError('Amount must be at least 0.01');
  }
  if (cents > MAX_AMOUNT_CENTS) {
    throw new InvalidAmountError('Amount exceeds the maximum allowed value');
  }
  if (Math.abs(Number(cents) / 100 - amount) > 1e-9) {
    throw new InvalidAmountError('Amount must have at most two decimal places');
  }

  return cents;
}

export function centsToNumber(cents: bigint): number {
  if (
    cents > BigInt(Number.MAX_SAFE_INTEGER) ||
    cents < -BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new RangeError(
      'Amount is too large to be represented as a JSON number',
    );
  }
  return Number(cents) / 100;
}

export function centsToDbString(cents: bigint): string {
  const negative = cents < 0n;
  const absolute = negative ? -cents : cents;
  const whole = absolute / 100n;
  const fraction = (absolute % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${fraction}`;
}
