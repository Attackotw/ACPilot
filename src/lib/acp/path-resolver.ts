/**
 * acp/path-resolver.ts — Resolve the kimi CLI binary path.
 *
 * Order: user-configured setting → known paths → `which kimi`.
 * ACPilot reads the configured path from the settings store so users
 * can override it from the Settings → ACP page.
 */

import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { execSync } from 'child_process';
import { getSetting } from '@/lib/db';

const DEFAULT_PATHS = [
  join(homedir(), '.kimi-code', 'bin', 'kimi'),
  '/opt/homebrew/bin/kimi',
  '/usr/local/bin/kimi',
];

/** Resolve the kimi CLI binary path: user setting > known paths > which. */
export function resolveKimiPath(): string {
  const configured = getSetting('kimi_path');
  if (configured && existsSync(configured)) return configured;
  for (const p of DEFAULT_PATHS) {
    if (existsSync(p)) return p;
  }
  try {
    return execSync('which kimi', { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function isKimiAvailable(): boolean {
  return resolveKimiPath().length > 0;
}
