"use client";

/**
 * ACPilot — ACP settings section. Configures the kimi CLI path used by
 * the ACP runtime to spawn `kimi acp`. Empty = auto-detect
 * (~/.kimi-code/bin/kimi → /opt/homebrew/bin/kimi → which kimi).
 *
 * NOTE: do NOT import @/lib/db here — it pulls better-sqlite3 (a native
 * server-only module) into the browser bundle. Read the current value
 * via the /api/settings/app endpoint instead.
 */

import { useEffect, useState } from "react";

export function AcpSection() {
  const [kimiPath, setKimiPath] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/settings/app")
      .then((r) => r.json())
      .then((data) => {
        setKimiPath(data?.settings?.kimi_path ?? "");
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    try {
      await fetch("/api/settings/app", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ settings: { kimi_path: kimiPath.trim() } }),
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      // ignore
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">ACP / kimi CLI</h1>
        <p className="text-sm text-muted-foreground mt-1">
          ACPilot 通过 ACP 协议接入 kimi code cli。配置 kimi 二进制路径以启用。
        </p>
      </div>

      <div className="space-y-3">
        <label className="block text-sm font-medium">kimi CLI 路径</label>
        <input
          value={kimiPath}
          onChange={(e) => setKimiPath(e.target.value)}
          placeholder="留空则自动探测 ~/.kimi-code/bin/kimi"
          className="w-full rounded-lg border bg-background px-3 py-2 text-sm"
          spellCheck={false}
        />
        <p className="text-xs text-muted-foreground">
          配置 kimi 二进制路径。留空则按 ~/.kimi-code/bin/kimi → /opt/homebrew/bin/kimi → which kimi 顺序探测。
        </p>
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={save}
          disabled={saving}
          className="rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-50"
        >
          {saving ? "保存中…" : "保存"}
        </button>
        {saved && <span className="text-sm text-emerald-500">已保存</span>}
      </div>
    </div>
  );
}
