import { readFileSync } from 'node:fs';

/**
 * Versioned prompt files (CLAUDE.md §11). To change a prompt, add a new file with the next
 * version (e.g. `classifier.v2.md`) and point this table at it, so the audit log records which
 * wording produced each explanation.
 */
const PROMPT_FILES = {
  classifier: 'classifier.v1.md',
  generator: 'generator.v1.md',
  /** Map step of map-reduce for documents over `generator.maxDocumentTokens` (§5.6). */
  generator_map: 'generator-map.v1.md',
} as const;

export type PromptName = keyof typeof PROMPT_FILES;

export interface Prompt {
  name: PromptName;
  /** e.g. "v1"; logged with each model call and stored in the audit log. */
  version: string;
  text: string;
}

function loadPrompt(name: PromptName): Prompt {
  const file = PROMPT_FILES[name];
  const version = /\.(v\d+)\.md$/.exec(file)?.[1];
  if (!version) throw new Error(`Prompt file ${file} has no version suffix`);
  // Read once at startup, so a missing prompt file stops the server instead of failing a request.
  const text = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8').trim();
  return { name, version, text };
}

export const PROMPTS: Readonly<Record<PromptName, Prompt>> = {
  classifier: loadPrompt('classifier'),
  generator: loadPrompt('generator'),
  generator_map: loadPrompt('generator_map'),
};

/** Prompt versions used for one request, as stored in `audit_explanations.prompt_versions_json`. */
export type PromptVersions = Partial<Record<PromptName, string>>;
