import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonAtomic } from './storage.js';

const API_ROOT = 'https://api.stackexchange.com/2.3';
const CACHE_TTL_MS = 60_000;
const MAX_RETRIES = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeCacheKey(endpoint, params) {
  const stableParams = Object.fromEntries(
    Object.entries(params).filter(([key]) => key !== 'key').sort(([a], [b]) => a.localeCompare(b))
  );
  return createHash('sha256')
    .update(JSON.stringify({ endpoint, params: stableParams }))
    .digest('hex');
}

function isRetryable(response, payload) {
  if ([429, 500, 502, 503, 504].includes(response.status)) return true;
  return ['throttle_violation', 'temporarily_unavailable', 'internal_error'].includes(payload?.error_name);
}

function retryDelay(response, payload, attempt) {
  const retryAfter = Number(response.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  if (Number.isFinite(payload?.backoff) && payload.backoff > 0) return payload.backoff * 1000;
  return Math.min(30_000, 1_000 * (2 ** attempt));
}

function snapshotFileName(prefix, runId, suffix) {
  return path.posix.join('raw', prefix, runId, `${suffix}.json`);
}

export function createStackExchangeClient({ dataDir, apiKey }) {
  const resolvedDataDir = path.resolve(dataDir);
  const cachePath = path.join(resolvedDataDir, 'raw', 'cache-index.json');
  const nextAllowedAt = new Map();
  let cacheIndexPromise;

  async function loadCacheIndex() {
    if (!cacheIndexPromise) {
      cacheIndexPromise = (async () => {
        try {
          return JSON.parse(await readFile(cachePath, 'utf8'));
        } catch (error) {
          if (error.code === 'ENOENT') return {};
          throw error;
        }
      })();
    }
    return cacheIndexPromise;
  }

  async function waitForBackoff(method) {
    const waitMs = (nextAllowedAt.get(method) ?? 0) - Date.now();
    if (waitMs > 0) await sleep(waitMs);
  }

  async function get(endpoint, params, { method, runId, snapshotPrefix, snapshotName }) {
    const requestParams = { site: 'stackoverflow', ...params };
    const cacheKey = makeCacheKey(endpoint, requestParams);
    const cacheIndex = await loadCacheIndex();
    const cached = cacheIndex[cacheKey];

    if (cached && Date.now() - Date.parse(cached.fetched_at) < CACHE_TTL_MS) {
      const cachedPath = path.resolve(resolvedDataDir, cached.file);
      if (cachedPath.startsWith(`${resolvedDataDir}${path.sep}`)) {
        try {
          const snapshot = JSON.parse(await readFile(cachedPath, 'utf8'));
          return snapshot.response;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }

    await waitForBackoff(method);

    const url = new URL(`${API_ROOT}/${endpoint}`);
    for (const [key, value] of Object.entries(requestParams)) {
      url.searchParams.set(key, String(value));
    }
    if (apiKey) url.searchParams.set('key', apiKey);

    let lastError;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      let response;
      let payload;

      try {
        response = await fetch(url, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'BugGraphStackExchangeIngest/0.1 (local research prototype)'
          },
          signal: AbortSignal.timeout(30_000)
        });
        payload = await response.json();
      } catch (error) {
        lastError = error;
        if (attempt === MAX_RETRIES) break;
        await sleep(Math.min(30_000, 1_000 * (2 ** attempt)));
        continue;
      }

      if (Number.isFinite(payload?.backoff) && payload.backoff > 0) {
        nextAllowedAt.set(method, Date.now() + payload.backoff * 1000);
      }

      if (!response.ok || payload?.error_id) {
        const error = new Error(
          `Stack Exchange API ${method} request failed (${response.status}): ` +
          `${payload?.error_name ?? 'http_error'} — ${payload?.error_message ?? response.statusText}`
        );
        error.status = response.status;
        lastError = error;

        if (attempt < MAX_RETRIES && isRetryable(response, payload)) {
          await sleep(retryDelay(response, payload, attempt));
          continue;
        }
        throw error;
      }

      const fetchedAt = new Date().toISOString();
      const relativeFile = snapshotFileName(snapshotPrefix, runId, snapshotName);
      const fullPath = path.join(resolvedDataDir, relativeFile);
      const snapshot = {
        fetched_at: fetchedAt,
        source: 'Stack Exchange API v2.3',
        site: 'stackoverflow',
        endpoint: `/${endpoint}`,
        parameters: requestParams,
        response: payload
      };

      await mkdir(path.dirname(fullPath), { recursive: true });
      await writeJsonAtomic(fullPath, snapshot);
      cacheIndex[cacheKey] = { fetched_at: fetchedAt, file: relativeFile };
      cacheIndexPromise = Promise.resolve(cacheIndex);
      await writeJsonAtomic(cachePath, cacheIndex);
      return payload;
    }

    throw new Error(`Stack Exchange API ${method} request failed after retries: ${lastError?.message ?? 'unknown error'}`);
  }

  return { get };
}
