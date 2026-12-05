import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.tmp-${process.pid}`;
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temporaryPath, filePath);
}

export async function readJsonOr(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export function mergeById(existing, incoming, idField, mergeRecord) {
  const records = new Map(existing.map((record) => [String(record[idField]), record]));
  for (const record of incoming) {
    const key = String(record[idField]);
    records.set(key, mergeRecord(records.get(key), record));
  }
  return [...records.values()];
}
