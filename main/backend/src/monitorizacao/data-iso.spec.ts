import { lerDataIso } from './data-iso';

describe('lerDataIso', () => {
  it.each([
    ['2026-06-01T10:00:00Z', '2026-06-01T10:00:00.000Z'],
    ['2026-06-01T10:00:00.123+01:00', '2026-06-01T09:00:00.123Z'],
    ['2026-06-01T10:00Z', '2026-06-01T10:00:00.000Z'],
    ['2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z'],
  ])('aceita %s', (entrada, esperado) => {
    expect(lerDataIso(entrada)?.toISOString()).toBe(esperado);
  });

  it.each([
    '2026-02-31T00:00:00Z',
    '2026-01-01T24:00:00Z',
    '2026-01-01T10:60:00Z',
    '2026-01-01T10:00:60Z',
    '2026-13-01T00:00:00Z',
    'Dec 5 2026',
    '2026-06-01T10:00:00',
    '2026-06-01',
    '',
  ])('rejeita %s', (entrada) => {
    expect(lerDataIso(entrada)).toBeNull();
  });
});
