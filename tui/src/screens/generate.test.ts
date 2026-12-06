import { expect, test } from 'bun:test';
import type { Asset, DesignRow } from '../api.js';
import { toPosterInput } from './generate.js';

const designs = [{ id: 'd1' }, { id: 'd2' }] as DesignRow[];
const assets: Asset[] = [
  { id: 'kunal', kind: 'leader', name: 'Kunal Panchal' },
  { id: 'bjp', kind: 'party_logo', name: 'BJP' },
  { id: 'modi', kind: 'leader', name: 'Narendra Modi' },
];
const form = {
  reference: '2',
  person: '1',
  logo: '1',
  leaders: '2',
  heroPhoto: '',
  hero: '',
  title: 'कुणाल / पांचाळ',
  designation: '',
  greeting: 'शुभेच्छा!',
  quote: '',
  senderName: 'भाजपा',
  senderRole: '',
  variants: '2',
};

test('turns the picked numbers into ids and " / " into line breaks', () => {
  expect(toPosterInput(form, designs, assets)).toEqual({
    referenceDesignId: 'd2',
    personAssetId: 'kunal',
    logoAssetId: 'bjp',
    leaderRowAssetIds: ['modi'],
    heroPhotoAssetId: undefined,
    hero: undefined,
    texts: {
      title: 'कुणाल\nपांचाळ',
      designation: undefined,
      greeting: 'शुभेच्छा!',
      quote: undefined,
      senderName: 'भाजपा',
      senderRole: undefined,
    },
    variants: 2,
  });
});

test('names the field that is wrong', () => {
  expect(toPosterInput({ ...form, logo: '5' }, designs, assets)).toBe('Logo: pick a number from its list');
  expect(toPosterInput({ ...form, greeting: ' ' }, designs, assets)).toBe('Greeting is required');
});
