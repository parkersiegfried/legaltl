import { asc, eq } from 'drizzle-orm';
import type { Db } from './client';
import { dimensions, tags } from './schema';

export interface VocabularyTag {
  key: string;
  label: string;
  description: string;
}

export interface VocabularyDimension {
  key: string;
  label: string;
  tags: VocabularyTag[];
}

/**
 * The whole tag vocabulary (§7.1), ordered by dimension key, then tag key. The order is stable so
 * the classifier's cacheable prompt prefix stays byte-identical between requests. Dimensions with
 * no tags are included with an empty list.
 */
export function loadVocabulary(db: Db): VocabularyDimension[] {
  const dimensionRows = db
    .select({ id: dimensions.id, key: dimensions.key, label: dimensions.label })
    .from(dimensions)
    .orderBy(asc(dimensions.key))
    .all();
  const tagRows = db
    .select({
      dimensionId: tags.dimensionId,
      key: tags.key,
      label: tags.label,
      description: tags.description,
    })
    .from(tags)
    .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
    .orderBy(asc(dimensions.key), asc(tags.key))
    .all();

  return dimensionRows.map((d) => ({
    key: d.key,
    label: d.label,
    tags: tagRows
      .filter((t) => t.dimensionId === d.id)
      .map(({ key, label, description }) => ({ key, label, description })),
  }));
}
