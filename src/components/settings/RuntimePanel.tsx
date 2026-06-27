"use client";

/**
 * ACPilot — single ACP runtime. This panel is simplified to a read-only
 * status card. The original multi-runtime picker (1955 lines of
 * claude/native/codex engine cards) is replaced because only one
 * runtime remains.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RuntimePanelProps {
  capabilityCells?: Record<string, unknown>;
}

export function RuntimePanel(_props: RuntimePanelProps = {}) {
  return (
    <div className="space-y-4 p-6">
      <h1 className="text-2xl font-semibold">Runtime</h1>
      <div className="rounded-lg border p-4">
        <p className="font-medium">ACP (kimi code cli)</p>
        <p className="text-sm text-muted-foreground mt-1">
          ACPilot 使用 ACP 协议接入 kimi code cli 作为唯一 runtime。
          后续可通过 ACP 接入更多 Code Agent。
        </p>
      </div>
    </div>
  );
}
