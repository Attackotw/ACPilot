/**
 * /api/acp/dispose — gracefully close the ACP (kimi code cli) child process.
 *
 * Called by the Electron main process during before-quit (parallel to
 * /api/codex/dispose) so the `kimi acp` subprocess is SIGTERM'd before the
 * Next.js server itself gets killed. Without this the kimi child orphans
 * when the parent server dies.
 *
 * Also reachable as a manual escape hatch. Best-effort: returns 200 even
 * if no client is connected or close() fails.
 */

import { NextResponse } from 'next/server';
import { getAcpClient } from '@/lib/acp/acp-client';

export const runtime = 'nodejs';

export async function POST() {
  try {
    await getAcpClient().close();
  } catch (err) {
    console.warn('[acp/dispose] close failed:', err);
  }
  return NextResponse.json({ ok: true });
}
