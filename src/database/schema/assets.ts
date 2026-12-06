import { pgEnum, snakeCase, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const assetKind = pgEnum('asset_kind', [
  'leader',
  'party_logo',
  'party_symbol',
]);

/** Photos and marks the party or person has authorised; the only images that may show a real leader. */
export const assets = snakeCase.table('assets', {
  id: uuid().primaryKey().defaultRandom(),
  kind: assetKind().notNull(),
  name: text().notNull(),
  imageKey: text().notNull(),
  /** Transparent PNG cutout of a leader, composited when generated likeness fails QA. */
  cutoutKey: text(),
  /** Reference to the consent or licence record that authorises use of this image. */
  authorization: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export type Asset = typeof assets.$inferSelect;
