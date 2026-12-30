"use client";

import { Component, type ReactNode, useSyncExternalStore } from "react";

const motion = "(prefers-reduced-motion: reduce)";
function listen(update: () => void) {
  const preference = window.matchMedia(motion);
  preference.addEventListener("change", update);
  return () => preference.removeEventListener("change", update);
}
let supported: boolean | undefined;
function mode() {
  if (window.matchMedia(motion).matches) return "static";
  if (supported === undefined) {
    try {
      const gl = document.createElement("canvas").getContext("webgl2");
      supported = !!gl;
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch { supported = false; }
  }
  return supported ? "live" : "static";
}

export class CanvasBoundary extends Component<{ fallback: ReactNode; children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function useInstrumentMode() {
  return useSyncExternalStore(listen, mode, () => "pending" as const);
}
