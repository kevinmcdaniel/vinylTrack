import { describe, it, expect } from 'vitest';
import { catalogKey, leadingLetters, suggestLabels } from './labels';

const label = (id: string, name: string, abbreviations: string[]) =>
  ({ id, name, abbreviations: abbreviations.map((abbreviation, i) => ({ id: `${id}-${i}`, abbreviation })) });
const columbia = label('l-col', 'Columbia', ['CL', 'CS']);
const blueNote = label('l-bn', 'Blue Note', ['BLP', 'BST']);
const bRecords = label('l-b', 'B Records', ['B']);
const capitol = label('l-cap', 'Capitol', ['T', 'ST']);
const stereoTwo = label('l-st', 'Stereo Two', ['ST']);
const bare = label('l-bare', 'Bare Digits', []);
const all = [stereoTwo, bare, capitol, bRecords, blueNote, columbia];
const ids = (catalogNumber: string) => suggestLabels(all, catalogNumber).map((l) => l.id);

// The same rule as the BE's GET /api/label?catalogNumber= (#164), run on the
// list the form already has, so suggesting needs no request.
describe('catalogKey', () => {
  it('ignores case, spaces and dashes, and is null when nothing is left', () => {
    expect(catalogKey(' CS-9914 ')).toBe('cs9914');
    expect(catalogKey('BST–84003')).toBe('bst84003');
    expect(catalogKey(' - ')).toBeNull();
  });
});

describe('suggestLabels', () => {
  it('suggests the label whose abbreviation starts the catalog number', () => {
    expect(ids('cs 9914')).toEqual(['l-col']);
  });

  it('ranks the longest matching abbreviation first', () => {
    expect(ids('BST 84003')).toEqual(['l-bn', 'l-b']);
  });

  it('lists labels sharing an abbreviation by name', () => {
    expect(ids('ST-1234')).toEqual(['l-cap', 'l-st']);
  });

  it('suggests nothing for bare digits, an unknown prefix, or a blank', () => {
    expect(ids('84003')).toEqual([]);
    expect(ids('ZZ 1')).toEqual([]);
    expect(ids('  ')).toEqual([]);
  });
});

describe('leadingLetters', () => {
  it('is the letters a catalog number starts with, for a new label’s abbreviation', () => {
    expect(leadingLetters('CS 9914')).toBe('CS');
    expect(leadingLetters(' bst-84003')).toBe('BST');
    expect(leadingLetters('84003')).toBe('');
  });
});
