import {
  addMoney,
  compareMoney,
  isZero,
  subtractMoney,
} from './money';

describe('money utils', () => {
  it('adds decimal amounts without float error', () => {
    expect(addMoney('0.10', '0.20')).toBe('0.30');
    expect(addMoney('1000.00', '2500.50')).toBe('3500.50');
    expect(addMoney('1999.99', '0.01')).toBe('2000.00');
  });

  it('subtracts decimal amounts without float error', () => {
    expect(subtractMoney('2000.00', '1000.00')).toBe('1000.00');
    expect(subtractMoney('3500.00', '1000.00')).toBe('2500.00');
    expect(subtractMoney('0.05', '0.05')).toBe('0.00');
  });

  it('refuses negative results', () => {
    expect(() => subtractMoney('1000.00', '2000.00')).toThrow();
  });

  it('rejects invalid amounts', () => {
    expect(() => addMoney('abc', '1')).toThrow();
    expect(() => addMoney('1.999', '0')).toThrow();
    expect(() => addMoney('-5', '0')).toThrow();
  });

  it('compares amounts', () => {
    expect(compareMoney('1000.00', '1000.00')).toBe(0);
    expect(compareMoney('1000.00', '2000.00')).toBe(-1);
    expect(compareMoney('3500.00', '2000.00')).toBe(1);
    expect(isZero('0.00')).toBe(true);
    expect(isZero('0.01')).toBe(false);
  });
});
