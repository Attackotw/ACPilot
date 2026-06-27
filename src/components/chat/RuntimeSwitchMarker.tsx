"use client";

/**
 * ACPilot — single ACP runtime. Runtime switching is no longer
 * applicable; this marker is stubbed. Kept so MessageList imports
 * resolve.
 */

export interface RuntimeSwitchPayload {
  from?: string;
  to: string;
}

export const RUNTIME_SWITCH_MARKER_PREFIX = "[runtime-switch";

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function parseRuntimeSwitchMarker(_content: string): RuntimeSwitchPayload | null {
  return null;
}

export function buildRuntimeSwitchMarker(_payload: RuntimeSwitchPayload): string {
  return "";
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export function RuntimeSwitchMarker(_props: { payload: RuntimeSwitchPayload }) {
  return null;
}
