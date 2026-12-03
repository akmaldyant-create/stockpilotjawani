export interface ToneStep {
  frequency: number;
  durationMs: number;
  offsetSec: number;
  type: OscillatorType;
  peakGain: number;
}

export const SUCCESS_TONE_STEPS: readonly ToneStep[] = [
  { frequency: 1318.5, durationMs: 95, offsetSec: 0, type: "triangle", peakGain: 0.55 },
  { frequency: 1760, durationMs: 150, offsetSec: 0.095, type: "triangle", peakGain: 0.6 },
];

export const ERROR_TONE_STEPS: readonly ToneStep[] = [
  { frequency: 300, durationMs: 150, offsetSec: 0, type: "sawtooth", peakGain: 0.42 },
  { frequency: 210, durationMs: 230, offsetSec: 0.17, type: "sawtooth", peakGain: 0.45 },
];

export const SCAN_SOUND_STORAGE_KEY = "stokin.scan.soundOn";

type AudioStateListener = (unlocked: boolean) => void;
type AudioContextFactory = () => AudioContext | null;

let sharedAudioCtx: AudioContext | null = null;
let customFactoryForTest: AudioContextFactory | null = null;
const stateListeners = new Set<AudioStateListener>();

function defaultAudioContextFactory(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  return new Ctx();
}

function notifyAudioState() {
  const unlocked = isScanAudioUnlocked();
  for (const listener of stateListeners) {
    try {
      listener(unlocked);
    } catch {
      // Ignore subscriber errors
    }
  }
}

function attachStateListener(ctx: AudioContext) {
  if (typeof ctx.addEventListener === "function") {
    try {
      ctx.addEventListener("statechange", notifyAudioState);
    } catch {
      // Ignore on restricted/mock contexts
    }
  }
}

function getOrCreateAudioContext(): AudioContext | null {
  if (sharedAudioCtx?.state === "closed") {
    sharedAudioCtx = null;
  }
  if (!sharedAudioCtx) {
    try {
      const factory = customFactoryForTest ?? defaultAudioContextFactory;
      sharedAudioCtx = factory();
      if (sharedAudioCtx) attachStateListener(sharedAudioCtx);
    } catch {
      sharedAudioCtx = null;
    }
  }
  return sharedAudioCtx;
}

export function isScanAudioUnlocked(): boolean {
  return sharedAudioCtx?.state === "running";
}

export function subscribeScanAudioState(listener: AudioStateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

/** Play a 1-sample silent buffer + resume AudioContext inside a user gesture. */
export async function unlockScanAudio(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  if (ctx.state !== "running") {
    try {
      if (typeof ctx.createBuffer === "function" && typeof ctx.createBufferSource === "function") {
        const buffer = ctx.createBuffer(1, 1, 22050);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start(0);
      }
    } catch {
      // Best-effort silent buffer unlock for WebKit/iOS Safari
    }

    try {
      await ctx.resume();
    } catch {
      notifyAudioState();
      return false;
    }
  }

  notifyAudioState();
  return ctx.state === "running";
}

function scheduleTones(ctx: AudioContext, steps: readonly ToneStep[]) {
  try {
    for (const step of steps) {
      const start = ctx.currentTime + step.offsetSec;
      const durationSec = step.durationMs / 1000;
      const attackEnd = start + Math.min(0.008, durationSec * 0.2);
      const releaseStart = Math.max(attackEnd, start + durationSec - 0.025);
      const end = start + durationSec;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = step.type;
      osc.frequency.setValueAtTime(step.frequency, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(step.peakGain, attackEnd);
      gain.gain.setValueAtTime(step.peakGain, releaseStart);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(end + 0.02);
    }
  } catch {
    // Ignore audio errors on restricted devices
  }
}

function playToneSequence(steps: readonly ToneStep[]) {
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    if (ctx.state === "running") {
      scheduleTones(ctx, steps);
      return;
    }

    if (ctx.state === "suspended") {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === "running") {
            scheduleTones(ctx, steps);
          }
          notifyAudioState();
        })
        .catch(() => {
          notifyAudioState();
        });
    }
  } catch {
    // Ignore audio errors on restricted devices
  }
}

function vibrateBestEffort(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore haptic errors on unsupported browsers
  }
}

/** Crisp double-beep upward tone for successful scan / return save. */
export function playScanSuccessSound() {
  playToneSequence(SUCCESS_TONE_STEPS);
  vibrateBestEffort(45);
}

/** Low double-buzz downward tone for scan errors, not-found, or validation warnings. */
export function playScanErrorSound() {
  playToneSequence(ERROR_TONE_STEPS);
  vibrateBestEffort([90, 60, 120]);
}

function getDefaultStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readSoundPreference(storage?: Pick<Storage, "getItem"> | null): boolean {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    if (!target) return true;
    const raw = target.getItem(SCAN_SOUND_STORAGE_KEY);
    if (raw === "0" || raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeSoundPreference(
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  try {
    const target = storage === undefined ? getDefaultStorage() : storage;
    if (!target) return;
    target.setItem(SCAN_SOUND_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

/** Test-only helper to reset shared AudioContext state and optional factory. */
export function resetAudioContextForTest(factory: AudioContextFactory | null = null) {
  sharedAudioCtx = null;
  customFactoryForTest = factory;
  stateListeners.clear();
}
