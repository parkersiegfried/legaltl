import { matchWiki, route, type Scope, type WikiMatch } from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, type Db } from './client';
import { runMigrations } from './migrate';
import { SAMPLE_PAGES, seedDatabase } from './seed';
import { auditExplanations, dimensions, pages, pageTags, sectionTags, tags } from './schema';
import { loadMatchablePages } from './wikiIndex';

let db: Db;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});

afterEach(() => {
  closeDatabase(db);
});

const tableNames = () =>
  db.$client
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' " +
        "AND name NOT IN ('__drizzle_migrations', 'sqlite_sequence') ORDER BY name",
    )
    .pluck()
    .all();

describe('migrations', () => {
  it('create every §7, §10 and §12 table', () => {
    expect(tableNames()).toEqual([
      'audit_explanations',
      'dimensions',
      'message_content',
      'page_tags',
      'pages',
      'section_tags',
      'site_content',
      'tags',
    ]);
  });

  it('are idempotent', () => {
    expect(() => runMigrations(db)).not.toThrow();
  });

  it('store no document fields in the audit log', () => {
    const columns = db.$client
      .prepare('SELECT name FROM pragma_table_info(?)')
      .pluck()
      .all('audit_explanations');
    expect(columns).toEqual([
      'id',
      'created_at',
      'request_id',
      'source',
      'intent',
      'query_text',
      'excerpt',
      'tags_json',
      'classifier_model',
      'generator_model',
      'prompt_versions_json',
      'output_md',
      'promoted_page_id',
    ]);
  });
});

describe('constraints', () => {
  const insertTag = () => {
    const { id: dimensionId } = db
      .insert(dimensions)
      .values({ key: 'clause_type', label: 'Clause type' })
      .returning({ id: dimensions.id })
      .get();
    return db
      .insert(tags)
      .values({ dimensionId, key: 'severability', label: 'Severability' })
      .returning({ id: tags.id })
      .get().id;
  };
  const insertPage = (slug = 'p') =>
    db.insert(pages).values({ slug, title: 'P', scope: 'clause' }).returning({ id: pages.id }).get()
      .id;

  it('block deleting a tag used by a page', () => {
    const tagId = insertTag();
    db.insert(pageTags).values({ pageId: insertPage(), tagId }).run();
    expect(() => db.delete(tags).where(eq(tags.id, tagId)).run()).toThrow(/FOREIGN KEY/);
  });

  it('block deleting a tag used by a section', () => {
    const tagId = insertTag();
    db.insert(sectionTags).values({ pageId: insertPage(), sectionAnchor: 'a', tagId }).run();
    expect(() => db.delete(tags).where(eq(tags.id, tagId)).run()).toThrow(/FOREIGN KEY/);
  });

  it('allow deleting an unused tag', () => {
    const tagId = insertTag();
    db.delete(tags).where(eq(tags.id, tagId)).run();
    expect(db.select().from(tags).all()).toEqual([]);
  });

  it("remove a page's tag links when the page is deleted", () => {
    const tagId = insertTag();
    const pageId = insertPage();
    db.insert(pageTags).values({ pageId, tagId }).run();
    db.insert(sectionTags).values({ pageId, sectionAnchor: 'a', tagId }).run();
    db.delete(pages).where(eq(pages.id, pageId)).run();
    expect(db.select().from(pageTags).all()).toEqual([]);
    expect(db.select().from(sectionTags).all()).toEqual([]);
  });

  it('reject duplicate slugs and duplicate tag keys within a dimension', () => {
    insertPage('same');
    expect(() => insertPage('same')).toThrow(/UNIQUE/);
    insertTag();
    const [dimension] = db.select().from(dimensions).all();
    expect(() =>
      db
        .insert(tags)
        .values({ dimensionId: dimension!.id, key: 'severability', label: 'Again' })
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('reject an invalid scope or status', () => {
    const insertRaw = (scope: string, status: string) =>
      db.$client
        .prepare(
          "INSERT INTO pages (slug, title, scope, status, created_at, updated_at) VALUES ('x', 'X', ?, ?, 0, 0)",
        )
        .run(scope, status);
    expect(() => insertRaw('legal_advice', 'draft')).toThrow(/CHECK/);
    expect(() => insertRaw('clause', 'archived')).toThrow(/CHECK/);
  });

  it('link a promoted page and its audit record both ways', () => {
    const { id: auditId } = db
      .insert(auditExplanations)
      .values({
        requestId: 'req-1',
        source: 'chat',
        intent: 'clause',
        queryText: 'What does this mean?',
        tagsJson: '[]',
        classifierModel: 'mock',
        generatorModel: 'mock',
        promptVersionsJson: '{}',
        outputMd: 'Explanation',
      })
      .returning({ id: auditExplanations.id })
      .get();
    const { id: pageId } = db
      .insert(pages)
      .values({ slug: 'promoted', title: 'Promoted', scope: 'clause', sourceAuditId: auditId })
      .returning({ id: pages.id })
      .get();
    db.update(auditExplanations)
      .set({ promotedPageId: pageId })
      .where(eq(auditExplanations.id, auditId))
      .run();

    db.delete(pages).where(eq(pages.id, pageId)).run();
    const audit = db
      .select()
      .from(auditExplanations)
      .where(eq(auditExplanations.id, auditId))
      .get();
    expect(audit?.promotedPageId).toBeNull();
  });
});

describe('seedDatabase', () => {
  it('creates the sample vocabulary and pages', () => {
    expect(seedDatabase(db)).toEqual({
      dimensionsCreated: 2,
      tagsCreated: 5,
      pagesCreated: 4,
      pagesSkipped: [],
    });
  });

  it('titles every sample page "[SAMPLE] ..." and its slug "sample-..."', () => {
    seedDatabase(db);
    for (const page of db.select().from(pages).all()) {
      expect(page.title).toMatch(/^\[SAMPLE\] /);
      expect(page.slug).toMatch(/^sample-/);
      expect(page.bodyMd).toContain('Placeholder text only');
    }
  });

  it('is idempotent and never overwrites edited pages', () => {
    seedDatabase(db);
    db.update(pages)
      .set({ title: 'Edited', bodyMd: 'Edited body' })
      .where(eq(pages.slug, 'sample-severability'))
      .run();

    expect(seedDatabase(db)).toEqual({
      dimensionsCreated: 0,
      tagsCreated: 0,
      pagesCreated: 0,
      pagesSkipped: SAMPLE_PAGES.map((p) => p.slug),
    });
    const edited = db.select().from(pages).where(eq(pages.slug, 'sample-severability')).get();
    expect(edited).toMatchObject({ title: 'Edited', bodyMd: 'Edited body' });
  });
});

describe('loadMatchablePages + matcher on seeded data (§5.5)', () => {
  beforeEach(() => {
    seedDatabase(db);
  });

  it('loads published pages only, with page and section tags', () => {
    const loaded = loadMatchablePages(db);
    expect(loaded.map((p) => p.slug).sort()).toEqual([
      'sample-employment-agreements',
      'sample-residential-leases',
      'sample-severability',
    ]);
    expect(loaded.find((p) => p.slug === 'sample-severability')).toEqual({
      slug: 'sample-severability',
      title: '[SAMPLE] Severability',
      scope: 'clause',
      status: 'published',
      tags: ['clause_type:severability'],
      sections: [
        { anchor: 'severability-in-employment-contracts', tags: ['contract_type:employment'] },
      ],
    });
  });

  it.each<{ scope: Scope; tags: string[]; expected: WikiMatch | null }>([
    {
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:employment'],
      expected: {
        pageSlug: 'sample-severability',
        sectionAnchor: 'severability-in-employment-contracts',
      },
    },
    {
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:lease'],
      expected: { pageSlug: 'sample-severability', sectionAnchor: null },
    },
    { scope: 'general', tags: ['clause_type:severability'], expected: null },
    {
      scope: 'general',
      tags: ['contract_type:lease'],
      expected: { pageSlug: 'sample-residential-leases', sectionAnchor: null },
    },
    // The draft Governing law page is never matched.
    { scope: 'clause', tags: ['clause_type:governing_law'], expected: null },
  ])('$scope $tags', ({ scope, tags: requestTags, expected }) => {
    expect(matchWiki({ scope, tags: requestTags }, loadMatchablePages(db))).toEqual(expected);
  });

  it('routes a seeded clause request with no match to the generator', () => {
    const decision = route(
      { intent: 'clause', tags: ['clause_type:governing_law'] },
      loadMatchablePages(db),
      { rickrollUrl: 'https://example.com' },
    );
    expect(decision).toEqual({ action: 'generated', scope: 'clause' });
  });

  it('skips section tags whose heading was renamed, with a warn', () => {
    db.update(pages)
      .set({ bodyMd: '## Renamed heading\n\nText.' })
      .where(eq(pages.slug, 'sample-severability'))
      .run();
    const log = { warn: vi.fn() };
    const severability = loadMatchablePages(db, log).find((p) => p.slug === 'sample-severability');
    expect(severability?.sections).toEqual([]);
    expect(log.warn).toHaveBeenCalledWith(
      {
        stage: 'wikiIndex',
        pageSlug: 'sample-severability',
        sectionAnchor: 'severability-in-employment-contracts',
      },
      expect.any(String),
    );
  });
});
