import { describe, expect, it } from 'vitest';
import { checkChapter, unsupportedTokens, type CheckClaim, type Passage } from './chapter';

const claims = new Map<string, CheckClaim>([
  [
    'c1',
    {
      id: 'c1',
      statement: 'Meera came to Arjun’s hostel room to borrow a kettle.',
      type: 'event',
      dateText: 'August 2019',
      location: 'hostel',
      quoteText: null,
    },
  ],
  [
    'c2',
    {
      id: 'c2',
      statement: 'Arjun remembers Meera saying she needed tea.',
      type: 'quote',
      dateText: '',
      location: '',
      quoteText: 'I need tea or I will fail this exam',
    },
  ],
]);
const people = ['Meera', 'Arjun'];
const p = (text: string, claimIds = ['c1'], kind: Passage['kind'] = 'narration'): Passage => ({
  id: 'p1',
  text,
  claimIds,
  kind,
});
const rules = (passages: Passage[]) =>
  checkChapter(passages, claims, people).map((i) => [i.rule, i.unsupported]);

describe('checkChapter', () => {
  it('accepts a faithful passage', () => {
    expect(
      rules([
        p('They met in August 2019, when Meera came to Arjun’s hostel room to borrow a kettle.'),
      ]),
    ).toEqual([]);
  });
  it('flags an inserted fictional detail: "It was raining"', () => {
    expect(rules([p('It was raining when Meera came to borrow a kettle.')])).toEqual([
      ['banned_word', '"raining" needs a fact that says it.'],
    ]);
  });
  it('flags names, months and numbers not in the linked facts, and inner states', () => {
    const r = rules([p('In September Rohan felt nervous about 3 kettles.')]);
    expect(r).toContainEqual(['names_numbers', '"Rohan" is not in the linked facts.']);
    expect(r).toContainEqual(['names_numbers', '"September" is not in the linked facts.']);
    expect(r).toContainEqual(['names_numbers', '"3" is not in the linked facts.']);
    expect(r).toContainEqual(['banned_word', '"felt" needs a fact that says it.']);
  });
  it('requires links to this chapter’s approved facts', () => {
    expect(rules([p('Meera borrowed a kettle.', [])])).toEqual([
      ['links', 'This passage is not linked to any fact.'],
    ]);
    expect(rules([p('Meera borrowed a kettle.', ['c1', 'other'])])).toEqual([
      ['links', 'Linked fact other is not an approved fact of this chapter.'],
    ]);
  });
  it('quotes only from remembered-quote facts', () => {
    expect(rules([p('Meera said "please".')])).toContainEqual([
      'quote',
      'Quotation marks are only for remembered quotes.',
    ]);
    expect(
      rules([
        p(
          'As Arjun remembers it, Meera said "I need tea or I will fail this exam".',
          ['c2'],
          'remembered_quote',
        ),
      ]),
    ).toEqual([]);
    expect(
      rules([p('As Arjun remembers it, Meera said "I love tea".', ['c2'], 'remembered_quote')]),
    ).toContainEqual(['quote', 'Quoted words must come from a remembered quote.']);
  });

  it('word budget is a ceiling: a short chapter is fine, a long one is flagged', () => {
    const short = checkChapter([p('Meera borrowed a kettle.')], claims, people, 400);
    expect(short.filter((i) => i.rule === 'length')).toEqual([]);
    const long = checkChapter([p('Meera borrowed a kettle. '.repeat(120))], claims, people, 400);
    expect(long.filter((i) => i.rule === 'length')).toHaveLength(1);
  });
});

describe('unsupportedTokens', () => {
  it('finds names, numbers and months missing from the source', () => {
    expect(
      unsupportedTokens('Meera, aged 19, came in May.', 'Meera asked to borrow my kettle').sort(),
    ).toEqual(['19', 'May']);
    expect(unsupportedTokens('Meera came in August 2019.', 'meera came; August 2019')).toEqual([]);
  });
});
