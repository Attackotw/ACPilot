// Server component — ACPilot single ACP runtime.
// Derives the capability matrix for the ACP runtime and passes it to
// the panel.

import { RuntimePanel } from "@/components/settings/RuntimePanel";
import { buildCapabilityMatrix } from "@/lib/harness/capability-matrix";

export default function SettingsRuntimePage() {
  const matrix = buildCapabilityMatrix();
  return (
    <RuntimePanel
      capabilityCells={{
        acp_runtime: matrix.acp_runtime,
      }}
    />
  );
}
