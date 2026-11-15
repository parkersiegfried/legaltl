import {
  adminPageListSchema,
  adminSiteContentResponseSchema,
  adminPageSchema,
  adminVocabularySchema,
  auditDetailSchema,
  auditListSchema,
  messageContentSchema,
  promoteResponseSchema,
  type DimensionInput,
  type MessageContent,
  type NewTagInput,
  type PageInput,
  type PageStatus,
  type Scope,
  type SiteContent,
  type TagInput,
} from '@legaltl/shared';
import { z } from 'zod';
import { request } from './api';

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body !== undefined && {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }),
});
const created = z.object({ id: z.int() });
const empty = z.unknown();
const meSchema = z.object({ authenticated: z.literal(true) });

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

/** Client for /api/admin (§9). The admin cookie is httpOnly; the browser sends it. */
export const adminApi = {
  login: (password: string) => request('/api/admin/login', json('POST', { password }), empty),
  logout: () => request('/api/admin/logout', json('POST'), empty),
  me: () => request('/api/admin/me', {}, meSchema),

  vocabulary: () => request('/api/admin/vocabulary', {}, adminVocabularySchema),
  createDimension: (input: DimensionInput) =>
    request('/api/admin/dimensions', json('POST', input), created),
  updateDimension: (id: number, input: DimensionInput) =>
    request(`/api/admin/dimensions/${id}`, json('PUT', input), empty),
  deleteDimension: (id: number) => request(`/api/admin/dimensions/${id}`, json('DELETE'), empty),
  createTag: (input: NewTagInput) => request('/api/admin/tags', json('POST', input), created),
  updateTag: (id: number, input: TagInput) =>
    request(`/api/admin/tags/${id}`, json('PUT', input), empty),
  deleteTag: (id: number) => request(`/api/admin/tags/${id}`, json('DELETE'), empty),

  pages: (filters: { status?: PageStatus; scope?: Scope }) =>
    request(`/api/admin/pages${query(filters)}`, {}, adminPageListSchema),
  page: (id: number) => request(`/api/admin/pages/${id}`, {}, adminPageSchema),
  createPage: (input: PageInput) =>
    request('/api/admin/pages', json('POST', input), adminPageSchema),
  updatePage: (id: number, input: PageInput) =>
    request(`/api/admin/pages/${id}`, json('PUT', input), adminPageSchema),
  deletePage: (id: number) => request(`/api/admin/pages/${id}`, json('DELETE'), empty),

  audit: (filters: {
    from?: number;
    to?: number;
    intent?: Scope;
    limit?: number;
    offset?: number;
  }) => request(`/api/admin/audit${query(filters)}`, {}, auditListSchema),
  auditRecord: (id: number) => request(`/api/admin/audit/${id}`, {}, auditDetailSchema),
  promote: (id: number) =>
    request(`/api/admin/audit/${id}/promote`, json('POST'), promoteResponseSchema),

  siteContent: () => request('/api/admin/site-content', {}, adminSiteContentResponseSchema),
  saveSiteContent: (content: SiteContent) =>
    request('/api/admin/site-content', json('PUT', content), adminSiteContentResponseSchema),

  messages: () => request('/api/admin/messages', {}, messageContentSchema),
  saveMessages: (content: MessageContent) =>
    request('/api/admin/messages', json('PUT', content), messageContentSchema),
};
