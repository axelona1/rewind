import type { ValidationResult } from './schemas.js';

export const FIREWORKS_ENDPOINT = 'https://api.fireworks.ai/inference/v1/chat/completions';
export const NEXUS_MODEL = 'auto';
export const NEXUS_TIMEOUT_MS = 20_000;
export const NEXUS_MAX_TOKENS = 6144;

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface FireworksMeta {
  servedModel: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
}

export class NexusError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status = 502, details?: unknown) {
    super(message);
    this.name = 'NexusError';
    this.status = status;
    this.details = details;
  }
}

export interface StructuredNexusOptions<T> {
  apiKey: string;
  messages: ChatMessage[];
  validate: (value: unknown) => ValidationResult<T>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  startedAt?: number;
}

export interface StructuredNexusResult<T> {
  data: T;
  meta: FireworksMeta;
}

interface RawCompletion {
  content: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
}

type CompletionOutcome =
  | { kind: 'result'; result: RawCompletion }
  | { kind: 'rejected-format' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Read the server-only key; never log or return this value. */
export function getFireworksApiKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env.FIREWORKS_API_KEY;
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitize(text: string, secret?: string): string {
  let output = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  if (secret) {
    output = output.split(secret).join('[redacted]');
  }
  return output.slice(0, 500);
}

function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function timeoutError(timeoutMs: number): NexusError {
  const seconds = Math.max(1, Math.round(timeoutMs / 1000));
  return new NexusError(`Nexus timed out after ${seconds}s.`, 504);
}

/**
 * Extract a JSON object from model text. Handles pure JSON, fenced blocks and
 * prose with an embedded object (used when response_format is not supported).
 */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('response was empty');
  }

  const candidates = [trimmed];
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) {
    candidates.push(fence[1].trim());
  }

  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next strategy.
    }
  }

  const start = trimmed.indexOf('{');
  if (start !== -1) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < trimmed.length; index += 1) {
      const char = trimmed[index];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          const candidate = trimmed.slice(start, index + 1);
          try {
            return JSON.parse(candidate);
          } catch {
            break;
          }
        }
      }
    }
  }

  throw new Error('no valid JSON object found');
}

function extractMessageContent(json: unknown): string {
  if (!isRecord(json)) {
    throw new NexusError('Nexus returned an unexpected response shape.', 502);
  }
  const choices = json.choices;
  if (!Array.isArray(choices) || choices.length === 0 || !isRecord(choices[0])) {
    throw new NexusError('Nexus response did not contain any choices.', 502);
  }
  const choice = choices[0];
  const message = choice.message;
  if (!isRecord(message)) {
    throw new NexusError('Nexus response did not contain a message.', 502);
  }
  const content = message.content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        return isRecord(part) && typeof part.text === 'string' ? part.text : '';
      })
      .join('');
  }
  if (choice.finish_reason === 'length') {
    throw new NexusError('Nexus output was truncated by max_tokens.', 502);
  }
  throw new NexusError('Nexus response did not contain text content.', 502);
}

function readModel(json: unknown): string | null {
  if (isRecord(json) && typeof json.model === 'string' && json.model.trim().length > 0) {
    return json.model.trim();
  }
  return null;
}

function readUsage(json: unknown): { promptTokens: number; completionTokens: number } {
  if (!isRecord(json) || !isRecord(json.usage)) {
    return { promptTokens: 0, completionTokens: 0 };
  }
  const prompt = json.usage.prompt_tokens;
  const completion = json.usage.completion_tokens;
  return {
    promptTokens:
      typeof prompt === 'number' && Number.isFinite(prompt) ? Math.max(0, Math.trunc(prompt)) : 0,
    completionTokens:
      typeof completion === 'number' && Number.isFinite(completion)
        ? Math.max(0, Math.trunc(completion))
        : 0,
  };
}

async function fetchOnce(
  apiKey: string,
  messages: ChatMessage[],
  useResponseFormat: boolean,
  fetchImpl: typeof fetch,
  deadline: number,
  timeoutMs: number,
): Promise<Response> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw timeoutError(timeoutMs);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remaining);
  const body: Record<string, unknown> = {
    model: NEXUS_MODEL,
    messages,
    max_tokens: NEXUS_MAX_TOKENS,
  };
  if (useResponseFormat) {
    body.response_format = { type: 'json_object' };
  }

  try {
    return await fetchImpl(FIREWORKS_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) {
      throw timeoutError(timeoutMs);
    }
    throw new NexusError(`Could not reach Nexus: ${sanitize(safeErrorMessage(error), apiKey)}`, 502);
  } finally {
    clearTimeout(timer);
  }
}

async function callCompletion(
  apiKey: string,
  messages: ChatMessage[],
  useResponseFormat: boolean,
  fetchImpl: typeof fetch,
  deadline: number,
  timeoutMs: number,
): Promise<CompletionOutcome> {
  const response = await fetchOnce(
    apiKey,
    messages,
    useResponseFormat,
    fetchImpl,
    deadline,
    timeoutMs,
  );

  if (!response.ok) {
    const rawError = await response.text().catch(() => '');
    const message = sanitize(rawError || response.statusText || 'upstream error', apiKey);
    const rejectedFormat =
      useResponseFormat &&
      (response.status === 400 ||
        response.status === 404 ||
        response.status === 422 ||
        /response_format/i.test(rawError));
    if (rejectedFormat) {
      return { kind: 'rejected-format' };
    }
    throw new NexusError(
      `Nexus request failed (${response.status}): ${message || 'upstream error'}`,
      502,
    );
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new NexusError('Nexus returned a non-JSON HTTP response.', 502);
  }

  const content = extractMessageContent(json);
  if (!content.trim()) {
    throw new NexusError('Nexus returned an empty response.', 502);
  }
  const usage = readUsage(json);
  return {
    kind: 'result',
    result: {
      content,
      model: readModel(json) ?? 'unknown',
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
    },
  };
}

/**
 * Ask Nexus Auto for JSON only, validate it, retry once with the validation
 * error, and return the validated payload plus router metadata.
 * Total time (including retries and response_format fallback) is bounded by timeoutMs.
 */
export async function requestNexusJson<T>(
  options: StructuredNexusOptions<T>,
): Promise<StructuredNexusResult<T>> {
  if (!options.apiKey || options.apiKey.trim().length === 0) {
    throw new NexusError('FIREWORKS_API_KEY is not configured on the server.', 500);
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new NexusError('Fetch is not available on the server.', 500);
  }

  const timeoutMs = options.timeoutMs ?? NEXUS_TIMEOUT_MS;
  const startedAt = options.startedAt ?? Date.now();
  const deadline = startedAt + timeoutMs;
  let messages: ChatMessage[] = options.messages.map((message) => ({ ...message }));
  let useResponseFormat = true;
  let promptTokens = 0;
  let completionTokens = 0;
  let servedModel = 'unknown';
  let lastError = '';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let outcome: CompletionOutcome;
    if (useResponseFormat) {
      outcome = await callCompletion(
        options.apiKey,
        messages,
        true,
        fetchImpl,
        deadline,
        timeoutMs,
      );
      if (outcome.kind === 'rejected-format') {
        useResponseFormat = false;
        outcome = await callCompletion(
          options.apiKey,
          messages,
          false,
          fetchImpl,
          deadline,
          timeoutMs,
        );
      }
    } else {
      outcome = await callCompletion(
        options.apiKey,
        messages,
        false,
        fetchImpl,
        deadline,
        timeoutMs,
      );
    }

    if (outcome.kind !== 'result') {
      throw new NexusError('Nexus rejected the JSON response format.', 502);
    }

    const completion = outcome.result;
    promptTokens += completion.promptTokens;
    completionTokens += completion.completionTokens;
    if (completion.model && completion.model !== 'unknown') {
      servedModel = completion.model;
    }

    let validationError = '';
    try {
      const parsed = extractJsonObject(completion.content);
      const validation = options.validate(parsed);
      if (validation.success) {
        return {
          data: validation.data,
          meta: {
            servedModel,
            latencyMs: Math.max(0, Date.now() - startedAt),
            promptTokens,
            completionTokens,
          },
        };
      }
      validationError = validation.error;
    } catch (error) {
      validationError = `response is not valid JSON: ${safeErrorMessage(error)}`;
    }

    lastError = validationError;
    if (attempt === 0) {
      messages = [
        ...messages,
        { role: 'assistant', content: completion.content },
        {
          role: 'user',
          content: `Your previous response was invalid: ${validationError}. Return ONLY a corrected JSON object that matches the required schema. Do not include markdown or extra text.`,
        },
      ];
    }
  }

  throw new NexusError(`Nexus returned invalid output after retry: ${lastError}`, 502, {
    validationError: lastError,
  });
}
