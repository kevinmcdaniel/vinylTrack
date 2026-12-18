import { describe, it, expect } from 'vitest';
import { prisma } from '../database.js';
import { catalogKey } from '../common/catalog.js';
import { seedLabels } from '../prisma/seedData.js';
import { T } from './setup.js';

// Record labels (#164): a master table, each label with zero or more
// catalog-number abbreviations. An album's label and catalog number are two
// separate fields; nothing ties one to the other.

const prismaCode = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (error) {
    return (error as { code?: string }).code ?? 'no-code';
  }
};

const newCollection = async (suffix: string) => {
  const owner = await prisma.user.create({ data: { email: `${T}label-${suffix}@example.com`, status: 'active' } });
  return prisma.collection.create({ data: { name: `${T}label-${suffix}`, kind: 'physical', ownerId: owner.id } });
};

describe('label schema', () => {
  it('keeps a label with several abbreviations and drops them with it', async () => {
    const label = await prisma.label.create({
      data: { name: `${T}Columbia`, abbreviations: { create: [{ abbreviation: 'CL' }, { abbreviation: 'CS' }] } },
      include: { abbreviations: true },
    });
    expect(label.abbreviations.map((a) => a.abbreviation).sort()).toEqual(['CL', 'CS']);

    await prisma.label.delete({ where: { id: label.id } });
    expect(await prisma.label_abbreviation.count({ where: { labelId: label.id } })).toBe(0);
  });

  it('allows a label with no abbreviations', async () => {
    const label = await prisma.label.create({ data: { name: `${T}Bare digits` }, include: { abbreviations: true } });
    expect(label.abbreviations).toEqual([]);
  });

  it('refuses the same abbreviation twice on one label', async () => {
    const label = await prisma.label.create({ data: { name: `${T}Twice`, abbreviations: { create: [{ abbreviation: 'BST' }] } } });
    expect(await prismaCode(prisma.label_abbreviation.create({ data: { labelId: label.id, abbreviation: 'BST' } }))).toBe('P2002');
  });

  it('lets two labels share an abbreviation', async () => {
    await prisma.label.create({ data: { name: `${T}Share A`, abbreviations: { create: [{ abbreviation: 'ST' }] } } });
    const b = await prisma.label.create({ data: { name: `${T}Share B`, abbreviations: { create: [{ abbreviation: 'ST' }] } }, include: { abbreviations: true } });
    expect(b.abbreviations).toHaveLength(1);
  });

  it('stores label and catalog number as separate, optional album fields', async () => {
    const collection = await newCollection('fields');
    const label = await prisma.label.create({ data: { name: `${T}Blue Note`, abbreviations: { create: [{ abbreviation: 'BLP' }] } } });

    const neither = await prisma.album.create({ data: { collectionId: collection.id, title: `${T}Neither` } });
    expect([neither.labelId, neither.catalogNumber]).toEqual([null, null]);

    // A catalog number that doesn't carry the label's abbreviation is fine.
    const both = await prisma.album.create({
      data: { collectionId: collection.id, title: `${T}Both`, labelId: label.id, catalogNumber: '84003', catalogNumberKey: catalogKey('84003') },
    });
    expect([both.labelId, both.catalogNumber]).toEqual([label.id, '84003']);
    const stored = await prisma.album.findUnique({ where: { id: both.id }, select: { catalogNumberKey: true } });
    expect(stored?.catalogNumberKey).toBe('84003');

    const numberOnly = await prisma.album.create({ data: { collectionId: collection.id, title: `${T}Number only`, catalogNumber: 'CS 9914' } });
    expect(numberOnly.labelId).toBeNull();
  });

  it('refuses to delete a label an album still uses', async () => {
    const collection = await newCollection('restrict');
    const label = await prisma.label.create({ data: { name: `${T}In use` } });
    await prisma.album.create({ data: { collectionId: collection.id, title: `${T}Uses label`, labelId: label.id } });
    expect(await prismaCode(prisma.label.delete({ where: { id: label.id } }))).toBe('P2003');
  });
});

describe('catalogKey', () => {
  it('ignores case, spaces and dashes', () => {
    expect(catalogKey('CS 9914')).toBe('cs9914');
    expect(catalogKey(' cs-9914 ')).toBe('cs9914');
    expect(catalogKey('BST–84003')).toBe('bst84003');
  });

  it('keeps other characters', () => {
    expect(catalogKey('ST/1234.A')).toBe('st/1234.a');
  });

  it('is null for blank or missing', () => {
    expect(catalogKey('  - ')).toBeNull();
    expect(catalogKey(null)).toBeNull();
    expect(catalogKey(undefined)).toBeNull();
  });
});

describe('seedLabels', () => {
  it('gives every label a name and seeds several abbreviations where labels used them', () => {
    const columbia = seedLabels.find((l) => l.name === 'Columbia');
    expect(columbia?.abbreviations).toEqual(['CL', 'CS']);
    expect(seedLabels.every((l) => l.name.trim().length > 0)).toBe(true);
  });

  it('has no duplicate abbreviation within a label', () => {
    for (const label of seedLabels) {
      const keys = label.abbreviations.map((a) => catalogKey(a));
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
