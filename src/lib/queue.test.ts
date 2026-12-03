import { describe, it, expect } from 'vitest';
import { FlashcardQueueManager, FlashcardArrayQueueFeeder } from './queue';
import type { ArrayCard } from './queue';

describe('FlashcardArrayQueueFeeder', () => {
  [
    {arrayLimit: 5, expected: ['a', 'b', 'a', 'b', 'c']},
    {arrayLimit: 2, expected: ['a', 'b', 'a', 'b', 'a']},
    {arrayLimit: 1, expected: ['a', null, 'a', null, 'a']},
    {arrayLimit: 0, expected: [null, null, null, null, null]},
  ].forEach(({ arrayLimit, expected }) =>
    it('returns the sequence ' + expected.join(', ') + ' using feeder and array of alphabets', () => {
      const manager = new FlashcardQueueManager();
      const cardsArray: ArrayCard[] = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }));
      const feeder = new FlashcardArrayQueueFeeder(manager, cardsArray.slice(0, arrayLimit));

      const results: string[] = Array.from(Array(5), () => (feeder.progress()?.id ?? null));

      expect(results).toEqual(expected);
    })
  );
});
