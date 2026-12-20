import { describe, expect, it } from '@jest/globals';
import {
  centsToDbString,
  centsToNumber,
  decimalToCents,
  InvalidAmountError,
  parseAmountToCents,
} from '../../src/wallet/money.js';

describe('money conversion', () => {
  it('parses positive amounts into exact integer cents', () => {
    expect(parseAmountToCents(0.01)).toBe(1n);
    expect(parseAmountToCents(10)).toBe(1000n);
    expect(parseAmountToCents(2500.1)).toBe(250010n);
    expect(parseAmountToCents(999999.99)).toBe(99999999n);
  });

  it('rejects non-positive, non-finite, over-precise and oversized amounts', () => {
    expect(() => parseAmountToCents(0)).toThrow(InvalidAmountError);
    expect(() => parseAmountToCents(-1)).toThrow('greater than zero');
    expect(() => parseAmountToCents(Number.NaN)).toThrow('finite');
    expect(() => parseAmountToCents(Number.POSITIVE_INFINITY)).toThrow(
      'finite',
    );
    expect(() => parseAmountToCents(1.005)).toThrow('two decimal places');
    expect(() => parseAmountToCents(0.001)).toThrow('at least 0.01');
    expect(() => parseAmountToCents(1_000_000_000_000.01)).toThrow('maximum');
  });

  it('converts database decimals and strings to cents', () => {
    expect(decimalToCents('2500.10')).toBe(250010n);
    expect(decimalToCents('-0.05')).toBe(-5n);
    expect(decimalToCents({ toFixed: () => '42.00' })).toBe(4200n);
    expect(decimalToCents(0.3)).toBe(30n);
  });

  it('round-trips cents through JSON numbers and database strings', () => {
    expect(centsToNumber(250010n)).toBe(2500.1);
    expect(centsToNumber(-5n)).toBe(-0.05);
    expect(centsToDbString(250010n)).toBe('2500.10');
    expect(centsToDbString(-5n)).toBe('-0.05');
    expect(centsToDbString(1n)).toBe('0.01');
  });

  it('refuses amounts that cannot be represented as a safe JSON number', () => {
    expect(() => centsToNumber(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(
      RangeError,
    );
  });
});
