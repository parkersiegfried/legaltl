import {
  redirectMessage,
  route,
  type AppConfig,
  type QueryRequest,
  type QueryResponse,
} from '@legaltl/shared';
import type { Db } from '../db/client';
import { loadMessageContent } from '../db/messageContent';
import { loadVocabulary } from '../db/vocabulary';
import { loadMatchablePages, loadPublishedPage } from '../db/wikiIndex';
import { AppError } from '../errors';
import type { ModelRole } from '../models/factory';
import type { ModelProvider } from '../models/provider';
import { classify } from './classify';
import { generate } from './generate';
import { elapsedMs, type PipelineLogger } from './stageLog';

/** Read access to session documents. The session store implements it. */
export interface SessionDocuments {
  /**
   * The extracted text of the session's document: a string, null when the session has no
   * document, or undefined when there is no such session (never created, expired, or closed).
   */
  getDocumentText(sessionId: string): string | null | undefined;
}

export interface QueryDeps {
  config: AppConfig;
  db: Db;
  providers: Record<ModelRole, ModelProvider>;
  sessions: SessionDocuments;
}

export interface QueryContext {
  requestId: string;
  /** Request-scoped logger carrying `requestId`. */
  log: PipelineLogger;
}

function documentFor(sessions: SessionDocuments, sessionId: string | undefined): string | null {
  if (sessionId === undefined) return null;
  const text = sessions.getDocumentText(sessionId);
  if (text === undefined) {
    throw new AppError('SESSION_NOT_FOUND', 'This session has expired or does not exist.');
  }
  return text;
}

/**
 * Answer one query (§5): classify, route, then serve a wiki page, generate an explanation, post a
 * redirect message, or rickroll. All decisions after classification are made in code.
 */
export async function runQuery(
  deps: QueryDeps,
  request: QueryRequest,
  { requestId, log }: QueryContext,
): Promise<QueryResponse> {
  const { config, db, providers } = deps;
  const startedAt = performance.now();
  const { source } = request;
  const text = request.text.trim();
  if (text.length > config.query.maxTextChars) {
    throw new AppError(
      'QUERY_TOO_LONG',
      `The ${source === 'highlight' ? 'selection' : 'question'} is ${text.length} characters long; the limit is ${config.query.maxTextChars}.`,
    );
  }
  const documentText = documentFor(deps.sessions, request.sessionId);

  log.info(
    { stage: 'query', source, textChars: text.length, hasDocument: documentText !== null },
    'query received',
  );
  // Query text only at debug, and never for highlights: their text is a document excerpt (§11).
  if (source === 'chat') log.debug({ stage: 'query', queryText: text }, 'query text');

  const classified = await classify({
    provider: providers.classifier,
    modelConfig: config.models.classifier,
    vocabulary: loadVocabulary(db),
    input: {
      source,
      text,
      documentHead: documentText?.slice(0, config.classifier.documentHeadChars) ?? null,
    },
    log,
  });
  const { intent, tags } = classified.classification;

  const routeStartedAt = performance.now();
  const decision = route({ intent, tags }, loadMatchablePages(db, log), {
    rickrollUrl: config.rickrollUrl,
    log,
  });
  log.info(
    {
      stage: 'route',
      durationMs: elapsedMs(routeStartedAt),
      action: decision.action,
      ...(decision.action === 'redirect_message' && { reason: decision.reason }),
      ...(decision.action === 'wiki' && {
        pageSlug: decision.match.pageSlug,
        sectionAnchor: decision.match.sectionAnchor,
      }),
    },
    'query routed',
  );

  let response: QueryResponse;
  switch (decision.action) {
    case 'rickroll':
      response = { requestId, action: 'rickroll', url: decision.url };
      break;
    case 'redirect_message':
      response = {
        requestId,
        action: 'redirect_message',
        message: redirectMessage(loadMessageContent(db), decision.reason),
      };
      break;
    case 'wiki': {
      // Same synchronous step as the match, so the page cannot be unpublished in between.
      const page = loadPublishedPage(db, decision.match.pageSlug);
      if (!page) throw new Error(`Matched page ${decision.match.pageSlug} is not published`);
      response = {
        requestId,
        action: 'wiki',
        wiki: {
          slug: page.slug,
          title: page.title,
          sectionAnchor: decision.match.sectionAnchor,
          disclaimerMd: loadMessageContent(db).wikiDisclaimerMd,
          markdown: page.bodyMd,
        },
      };
      break;
    }
    case 'generated': {
      const generated = await generate(
        { provider: providers.generator, config, db, log },
        {
          requestId,
          source,
          intent: decision.scope,
          text,
          tags,
          documentText,
          classifierModel: classified.model,
          classifierPromptVersion: classified.promptVersion,
        },
      );
      response = {
        requestId,
        action: 'generated',
        generated: {
          disclaimerMd: loadMessageContent(db).disclaimerMd,
          markdown: generated.markdown,
          auditId: generated.auditId,
        },
      };
      break;
    }
  }

  log.info(
    { stage: 'query', durationMs: elapsedMs(startedAt), intent, action: response.action },
    'query answered',
  );
  return response;
}
