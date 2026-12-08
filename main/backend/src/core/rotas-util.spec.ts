import { dataAcores, distanciaKm, eDataValida } from './rotas-util';

describe('distanciaKm (haversine)', () => {
  it('Paris to London is about 343.5 km in a straight line', () => {
    expect(distanciaKm([48.8566, 2.3522], [51.5074, -0.1278])).toBeCloseTo(
      343.5,
      0,
    );
  });

  it('a point to itself is 0 km', () => {
    expect(distanciaKm([37.74, -25.66], [37.74, -25.66])).toBe(0);
  });
});

describe('dataAcores', () => {
  it('in winter (UTC-1) 00:30 UTC is still the previous day in the Azores', () => {
    expect(dataAcores(new Date('2026-12-08T00:30:00Z'))).toBe('2026-12-07');
  });

  it('in winter 01:00 UTC is already the new day in the Azores', () => {
    expect(dataAcores(new Date('2026-12-08T01:00:00Z'))).toBe('2026-12-08');
  });

  it('in summer (UTC+0) 00:30 UTC is the same day in the Azores', () => {
    expect(dataAcores(new Date('2026-07-15T00:30:00Z'))).toBe('2026-07-15');
  });
});

describe('eDataValida', () => {
  it.each(['2026-12-08', '2028-02-29'])('accepts the real day %s', (data) => {
    expect(eDataValida(data)).toBe(true);
  });

  it.each([
    '2026-02-30',
    '2026-02-29',
    '2026-13-01',
    '08-12-2026',
    '2026-12-8',
    '',
    20261208,
  ])('refuses %p', (data) => {
    expect(eDataValida(data)).toBe(false);
  });
});
