import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

export interface Env {
  apiToken: string;
  baseUrl: string;
  defaultProjectId: number;
}

function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function loadEnv(): Env {
  const envFile = process.env.VIKUNJA_ENV_FILE ?? resolve(homedir(), '.vikunja-env');
  let fileVars: Record<string, string> = {};
  if (existsSync(envFile)) {
    fileVars = parseDotEnv(readFileSync(envFile, 'utf-8'));
  }

  const apiToken =
    process.env.VIKUNJA_API_TOKEN ?? fileVars.VIKUNJA_API_TOKEN ?? fileVars.API_TOKEN ?? '';
  const baseUrl =
    process.env.VIKUNJA_SERVICE_URL ?? fileVars.VIKUNJA_SERVICE_URL ?? fileVars.SERVICE_URL ?? '';

  if (!apiToken) {
    throw new Error(
      `vikunja-mcp: missing API token. Set VIKUNJA_API_TOKEN env var or put API_TOKEN=... in ${envFile}`,
    );
  }
  if (!baseUrl) {
    throw new Error(
      `vikunja-mcp: missing service URL. Set VIKUNJA_SERVICE_URL env var or put SERVICE_URL=... in ${envFile}`,
    );
  }

  const projectId = Number(
    process.env.VIKUNJA_DEFAULT_PROJECT_ID ?? fileVars.VIKUNJA_DEFAULT_PROJECT_ID ?? '1',
  );

  return {
    apiToken,
    baseUrl: baseUrl.replace(/\/$/, ''),
    defaultProjectId: Number.isFinite(projectId) ? projectId : 1,
  };
}
