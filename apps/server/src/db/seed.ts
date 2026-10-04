import { formatTagRef, parseSections, type PageStatus, type Scope } from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import type { Db } from './client';
import { dimensions, pages, pageTags, sectionTags, tags } from './schema';

/**
 * Development seed data: a small vocabulary and clearly fake "[SAMPLE] ..." wiki pages that
 * reproduce the matcher examples in CLAUDE.md §5.5. Not legal content.
 */

interface SeedDimension {
  key: string;
  label: string;
  tags: { key: string; label: string; description: string }[];
}

interface SeedPage {
  slug: string;
  title: string;
  scope: Scope;
  status: PageStatus;
  /** Page tags, as `dimensionKey:tagKey`. */
  tags: string[];
  /** Section tags keyed by H2 heading text; anchors are computed with `parseSections`. */
  sectionTags: Record<string, string[]>;
  bodyMd: string;
}

export const SAMPLE_VOCABULARY: SeedDimension[] = [
  {
    key: 'contract_type',
    label: 'Contract type',
    tags: [
      {
        key: 'employment',
        label: 'Employment agreement',
        description: 'A contract between an employer and an employee about a job.',
      },
      {
        key: 'lease',
        label: 'Lease',
        description: 'A contract to rent property, such as an apartment, house, or office.',
      },
      {
        key: 'nda',
        label: 'Non-disclosure agreement',
        description: 'A contract to keep shared information confidential.',
      },
    ],
  },
  {
    key: 'clause_type',
    label: 'Clause type',
    tags: [
      {
        key: 'severability',
        label: 'Severability',
        description:
          'A clause saying the rest of the contract still applies if one part is invalid.',
      },
      {
        key: 'governing_law',
        label: 'Governing law',
        description: "A clause choosing which state's law applies to the contract.",
      },
    ],
  },
];

const PLACEHOLDER_NOTICE =
  '> **Sample page for development.** Placeholder text only. It is not legal content and has ' +
  'not been reviewed. Replace or delete it before real use.';

function sampleBody(...sections: [heading: string, text: string][]): string {
  const parts = sections.map(([heading, text]) => `## ${heading}\n\n${text}`);
  return [PLACEHOLDER_NOTICE, ...parts].join('\n\n') + '\n';
}

export const SAMPLE_PAGES: SeedPage[] = [
  {
    slug: 'sample-severability',
    title: '[SAMPLE] Severability',
    scope: 'clause',
    status: 'published',
    tags: ['clause_type:severability'],
    sectionTags: { 'Severability in employment contracts': ['contract_type:employment'] },
    bodyMd: sampleBody(
      ['What this page covers', 'Placeholder overview of severability clauses.'],
      [
        'Severability in employment contracts',
        'Placeholder text for the employment-specific section. It is matched when a request is ' +
          'tagged with both the severability clause and the employment contract type.',
      ],
    ),
  },
  {
    slug: 'sample-residential-leases',
    title: '[SAMPLE] Residential leases',
    scope: 'general',
    status: 'published',
    tags: ['contract_type:lease'],
    sectionTags: {},
    bodyMd: sampleBody(['What this page covers', 'Placeholder overview of residential leases.']),
  },
  {
    slug: 'sample-employment-agreements',
    title: '[SAMPLE] Employment agreements',
    scope: 'general',
    status: 'published',
    tags: ['contract_type:employment'],
    sectionTags: {},
    bodyMd: sampleBody(['What this page covers', 'Placeholder overview of employment agreements.']),
  },
  {
    slug: 'sample-governing-law',
    title: '[SAMPLE] Governing law',
    scope: 'clause',
    status: 'draft',
    tags: ['clause_type:governing_law'],
    sectionTags: {},
    bodyMd: sampleBody([
      'What this page covers',
      'Placeholder draft. Drafts are never shown to users or matched.',
    ]),
  },
];

export interface SeedSummary {
  dimensionsCreated: number;
  tagsCreated: number;
  pagesCreated: number;
  /** Slugs of sample pages that already existed and were left untouched. */
  pagesSkipped: string[];
}

/**
 * Insert the sample vocabulary and pages. Idempotent and non-destructive: existing dimensions,
 * tags, and pages (matched by key or slug) are left as they are.
 */
export function seedDatabase(db: Db): SeedSummary {
  return db.transaction((tx) => {
    const summary: SeedSummary = {
      dimensionsCreated: 0,
      tagsCreated: 0,
      pagesCreated: 0,
      pagesSkipped: [],
    };

    for (const dimension of SAMPLE_VOCABULARY) {
      summary.dimensionsCreated += tx
        .insert(dimensions)
        .values({ key: dimension.key, label: dimension.label })
        .onConflictDoNothing()
        .run().changes;
      const row = tx
        .select({ id: dimensions.id })
        .from(dimensions)
        .where(eq(dimensions.key, dimension.key))
        .get();
      if (!row) throw new Error(`Seed: dimension ${dimension.key} was not created`);
      for (const tag of dimension.tags) {
        summary.tagsCreated += tx
          .insert(tags)
          .values({ dimensionId: row.id, ...tag })
          .onConflictDoNothing()
          .run().changes;
      }
    }

    const tagIdByRef = new Map(
      tx
        .select({ id: tags.id, dimensionKey: dimensions.key, tagKey: tags.key })
        .from(tags)
        .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
        .all()
        .map((r) => [formatTagRef(r.dimensionKey, r.tagKey), r.id]),
    );
    const tagId = (ref: string): number => {
      const id = tagIdByRef.get(ref);
      if (id === undefined) throw new Error(`Seed: unknown tag ${ref}`);
      return id;
    };

    for (const page of SAMPLE_PAGES) {
      const existing = tx
        .select({ id: pages.id })
        .from(pages)
        .where(eq(pages.slug, page.slug))
        .get();
      if (existing) {
        summary.pagesSkipped.push(page.slug);
        continue;
      }

      const { id: pageId } = tx
        .insert(pages)
        .values({
          slug: page.slug,
          title: page.title,
          scope: page.scope,
          status: page.status,
          bodyMd: page.bodyMd,
        })
        .returning({ id: pages.id })
        .get();
      if (page.tags.length > 0) {
        tx.insert(pageTags)
          .values(page.tags.map((ref) => ({ pageId, tagId: tagId(ref) })))
          .run();
      }

      const anchorByHeading = new Map(parseSections(page.bodyMd).map((s) => [s.heading, s.anchor]));
      for (const [heading, refs] of Object.entries(page.sectionTags)) {
        const sectionAnchor = anchorByHeading.get(heading);
        if (sectionAnchor === undefined) {
          throw new Error(`Seed: page ${page.slug} has no H2 heading "${heading}"`);
        }
        tx.insert(sectionTags)
          .values(refs.map((ref) => ({ pageId, sectionAnchor, tagId: tagId(ref) })))
          .run();
      }
      summary.pagesCreated += 1;
    }
    return summary;
  });
}
