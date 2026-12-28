import { describe, expect, it } from 'vitest';
import { bookingFixture } from '../testing/fakeBookingsSource';
import { findNameMatches, nameMatch } from './sameName';

// ⚠️ Fake customers only.

describe('the same name', () => {
  it.each([
    ['Mario Rossi', 'rossi mario'],
    ['Giusy', 'giusy'],
    ['Di Gregorio', 'DiGregorio'],
    ['Di Gregorio', 'di gregorio'],
    ["D'Agata", 'D Agata'],
    ['D’Agata', 'dagata'],
    ['De La Rosa', 'delarosa'],
    ['Patanè', 'PATANE'],
    ['Mario\u00a0Rossi', 'Mario Rossi'],
    ['  Mario   Rossi ', 'Mario Rossi'],
  ])('«%s» is «%s»', (a, b) => {
    expect(nameMatch(a, b, true)).toBe('same');
    expect(nameMatch(b, a, true)).toBe('same');
    expect(nameMatch(a, b, false)).toBe('same');
  });

  it.each([['', 'Rossi'], ['Rossi', ''], ['', ''], ['   ', '   '], ['’', '’']])('an empty name matches nothing («%s», «%s»)', (a, b) => {
    expect(nameMatch(a, b, true)).toBeNull();
  });
});

describe('a similar name', () => {
  it.each([
    ['Santa Russo', 'Mario Russo'],
    ['Lombardo', 'Lombardo tappezziere'],
    ['Mario Rossi', 'Anna Rossi'],
    ['Mario Di Gregorio', 'DiGregorio'],
  ])('«%s» is like «%s»', (a, b) => {
    expect(nameMatch(a, b, true)).toBe('similar');
    expect(nameMatch(b, a, true)).toBe('similar');
  });

  it.each([
    ['Mario Rossi', 'Mario Bianchi'],
    ['Maria', 'Maria Grazia'],
    ['Mario', 'Mario Rossi'],
    ['Lomb', 'Lombardo'],
    ['Lomb', 'Lombardo tappezziere'],
    ['Al Bo', 'Bo'],
    ['Rossi G', 'Bianchi G'],
    ['Di', 'Di Mauro'],
  ])('«%s» is nothing like «%s»', (a, b) => {
    expect(nameMatch(a, b, true)).toBeNull();
    expect(nameMatch(b, a, true)).toBeNull();
  });

  it('a particle at the end stays a word of its own', () => {
    expect(nameMatch('Lombardo La', 'Lombardo', true)).toBe('similar');
    expect(nameMatch('Lombardo La', 'La Lombardo', true)).toBeNull();
  });

  it('⚠️ outside Italy only the last words are compared, first names or not', () => {
    expect(nameMatch('John Smith', 'Anna Smith', false)).toBe('similar');
    expect(nameMatch('Smith tappezziere', 'Smith', false)).toBeNull();
    expect(nameMatch('Mario Rossi', 'Mario Bianchi', false)).toBeNull();
    expect(nameMatch('Anna Mario', 'John Mario', false)).toBe('similar');
    expect(nameMatch('Anna Mario', 'John Mario', true)).toBeNull();
  });
});

describe('the bookings found', () => {
  const booking = (id: string, extra: Partial<Parameters<typeof bookingFixture>[0]> = {}) =>
    bookingFixture({ id, customerName: 'Lombardo', date: '2026-11-18', ...extra });
  const held = [
    booking('late', { time: '18:00', number: 1 }),
    booking('second', { time: '09:00', number: 7 }),
    booking('first', { time: '09:00', number: 2, customerName: 'Lombardo tappezziere' }),
    booking('cancelled', { status: 'cancelled' }),
    booking('elsewhere', { date: '2026-11-19' }),
    booking('other', { customerName: 'Prova' }),
  ];
  const find = (extra: Partial<Parameters<typeof findNameMatches>[0]> = {}) =>
    findNameMatches({ name: 'lombardo', date: '2026-11-18', editingId: null, bookings: held, italian: true, ...extra })
      .map(match => [match.booking.id, match.kind]);

  it('that day, not cancelled, earliest first then by number, each marked', () => {
    expect(find()).toEqual([['first', 'similar'], ['second', 'same'], ['late', 'same']]);
  });

  it('never the one being edited', () => {
    expect(find({ editingId: 'second' })).toEqual([['first', 'similar'], ['late', 'same']]);
  });

  it('nothing while no day or no name is there', () => {
    expect(find({ date: '' })).toEqual([]);
    expect(find({ name: '' })).toEqual([]);
  });
});

describe('as people really type them (review)', () => {
  it.each([
    ['Rossi.', 'Rossi'], ['Rossi, Mario', 'Mario Rossi'], ['Sig.ra Rossi', 'Rossi'], ['Mariagrazia', 'Maria Grazia'], ["D'Agata", 'D Agata'],
  ])('«%s» is «%s»', (a, b) => {
    expect(nameMatch(a, b, true)).toBe('same');
  });
  it.each([
    ['Paola', 'Paola Bianchi'], ['Giovanna Rossi', 'Giovanna Greco'], ['Sig.ra Rossi', 'Sig.ra Greco'], ['Totò Russo', 'Totò Greco'],
  ])('«%s» is not like «%s»', (a, b) => {
    expect(nameMatch(a, b, true)).toBeNull();
  });
  it('a title alone is still a name', () => {
    expect(nameMatch('Signora', 'signora', true)).toBe('same');
  });
});
