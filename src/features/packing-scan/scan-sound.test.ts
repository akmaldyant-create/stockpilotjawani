import assert from "node:assert/strict";
import test from "node:test";
import {
  ERROR_TONE_STEPS,
  SCAN_SOUND_STORAGE_KEY,
  SUCCESS_TONE_STEPS,
  isScanAudioUnlocked,
  playScanErrorSound,
  playScanSuccessSound,
  readSoundPreference,
  resetAudioContextForTest,
  subscribeScanAudioState,
  unlockScanAudio,
  writeSoundPreference,
} from "./scan-sound";

interface RecordedOscillator {
  type: OscillatorType;
  frequencies: number[];
  startedAt: number | null;
  stoppedAt: number | null;
  peakGain: number | null;
}

class FakeAudioContext {
  state: AudioContextState;
  currentTime = 10;
  destination = {} as AudioDestinationNode;
  oscillators: RecordedOscillator[] = [];
  silentBuffersStarted = 0;
  resumeCalls = 0;
  private rejectResume = false;
  private deferredResume: { resolve: () => void; reject: (err: Error) => void } | null = null;
  private listeners = new Set<() => void>();

  constructor(initialState: AudioContextState = "running", options?: { rejectResume?: boolean; manualResume?: boolean }) {
    this.state = initialState;
    this.rejectResume = Boolean(options?.rejectResume);
    if (options?.manualResume) {
      this.deferredResume = { resolve: () => {}, reject: () => {} };
    }
  }

  addEventListener(type: string, listener: () => void) {
    if (type === "statechange") this.listeners.add(listener);
  }

  private emitStateChange() {
    for (const listener of this.listeners) listener();
  }

  createBuffer() {
    return {} as AudioBuffer;
  }

  createBufferSource() {
    return {
      buffer: null as AudioBuffer | null,
      connect: () => {},
      start: () => {
        this.silentBuffersStarted += 1;
      },
    };
  }

  createOscillator() {
    const record: RecordedOscillator = {
      type: "sine",
      frequencies: [],
      startedAt: null,
      stoppedAt: null,
      peakGain: null,
    };
    this.oscillators.push(record);
    return {
      get type() {
        return record.type;
      },
      set type(val: OscillatorType) {
        record.type = val;
      },
      frequency: {
        setValueAtTime: (freq: number) => {
          record.frequencies.push(freq);
        },
      },
      connect: (gainNode: { _record?: RecordedOscillator; _peakGain?: number | null }) => {
        gainNode._record = record;
        if (gainNode._peakGain !== undefined && gainNode._peakGain !== null) {
          record.peakGain = gainNode._peakGain;
        }
      },
      start: (when: number) => {
        record.startedAt = when;
      },
      stop: (when: number) => {
        record.stoppedAt = when;
      },
    };
  }

  createGain() {
    const gainNode: {
      _record?: RecordedOscillator;
      _peakGain?: number | null;
      gain: {
        setValueAtTime: (val: number) => void;
        linearRampToValueAtTime: (val: number) => void;
        exponentialRampToValueAtTime: () => void;
      };
      connect: () => void;
    } = {
      _peakGain: null,
      gain: {
        setValueAtTime: (val: number) => {
          if (val > 0.01) {
            gainNode._peakGain = val;
            if (gainNode._record) gainNode._record.peakGain = val;
          }
        },
        linearRampToValueAtTime: (val: number) => {
          if (val > 0.01) {
            gainNode._peakGain = val;
            if (gainNode._record) gainNode._record.peakGain = val;
          }
        },
        exponentialRampToValueAtTime: () => {},
      },
      connect: () => {},
    };
    return gainNode;
  }

  resume(): Promise<void> {
    this.resumeCalls += 1;
    if (this.deferredResume) {
      return new Promise<void>((resolve, reject) => {
        this.deferredResume = {
          resolve: () => {
            this.state = "running";
            this.emitStateChange();
            resolve();
          },
          reject: (err: Error) => {
            reject(err);
          },
        };
      });
    }
    if (this.rejectResume) {
      return Promise.reject(new Error("Autoplay blocked"));
    }
    this.state = "running";
    this.emitStateChange();
    return Promise.resolve();
  }

  finishManualResume() {
    this.deferredResume?.resolve();
  }
}

test("readSoundPreference & writeSoundPreference persist state safely", () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, val);
    },
  };

  assert.equal(readSoundPreference(storage), true);

  writeSoundPreference(false, storage);
  assert.equal(store.get(SCAN_SOUND_STORAGE_KEY), "0");
  assert.equal(readSoundPreference(storage), false);

  writeSoundPreference(true, storage);
  assert.equal(store.get(SCAN_SOUND_STORAGE_KEY), "1");
  assert.equal(readSoundPreference(storage), true);

  store.set(SCAN_SOUND_STORAGE_KEY, "false");
  assert.equal(readSoundPreference(storage), false);

  const brokenStorage = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(readSoundPreference(brokenStorage), true);
  assert.doesNotThrow(() => writeSoundPreference(false, brokenStorage));
});

test("playScanSuccessSound & playScanErrorSound schedule exact tones when running", () => {
  const ctx = new FakeAudioContext("running");
  resetAudioContextForTest(() => ctx as unknown as AudioContext);

  playScanSuccessSound();
  assert.equal(ctx.oscillators.length, SUCCESS_TONE_STEPS.length);
  SUCCESS_TONE_STEPS.forEach((step, idx) => {
    const osc = ctx.oscillators[idx];
    assert.equal(osc.type, step.type);
    assert.deepEqual(osc.frequencies, [step.frequency]);
    assert.equal(osc.peakGain, step.peakGain);
    assert.ok(osc.startedAt !== null && osc.stoppedAt !== null && osc.stoppedAt > osc.startedAt);
  });

  ctx.oscillators = [];
  playScanErrorSound();
  assert.equal(ctx.oscillators.length, ERROR_TONE_STEPS.length);
  ERROR_TONE_STEPS.forEach((step, idx) => {
    const osc = ctx.oscillators[idx];
    assert.equal(osc.type, step.type);
    assert.deepEqual(osc.frequencies, [step.frequency]);
    assert.equal(osc.peakGain, step.peakGain);
  });

  resetAudioContextForTest(null);
});

test("playScanSuccessSound waits for suspended AudioContext to resume before scheduling oscillators", async () => {
  const ctx = new FakeAudioContext("suspended", { manualResume: true });
  resetAudioContextForTest(() => ctx as unknown as AudioContext);

  playScanSuccessSound();
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(ctx.oscillators.length, 0);

  ctx.finishManualResume();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(ctx.oscillators.length, SUCCESS_TONE_STEPS.length);
  resetAudioContextForTest(null);
});

test("unlockScanAudio resolves true/false, notifies subscribers, and recovers closed AudioContext", async () => {
  const suspendedCtx = new FakeAudioContext("suspended");
  resetAudioContextForTest(() => suspendedCtx as unknown as AudioContext);

  const states: boolean[] = [];
  const unsub = subscribeScanAudioState((unlocked) => states.push(unlocked));

  assert.equal(isScanAudioUnlocked(), false);
  const unlocked = await unlockScanAudio();
  assert.equal(unlocked, true);
  assert.equal(isScanAudioUnlocked(), true);
  assert.equal(suspendedCtx.silentBuffersStarted, 1);
  assert.ok(states.includes(true));

  // Simulate browser closing the context; next unlock should recreate a fresh one
  suspendedCtx.state = "closed";
  const freshCtx = new FakeAudioContext("suspended");
  let callCount = 0;
  resetAudioContextForTest(() => {
    callCount += 1;
    return (callCount === 1 ? suspendedCtx : freshCtx) as unknown as AudioContext;
  });

  await unlockScanAudio();
  suspendedCtx.state = "closed";
  const recovered = await unlockScanAudio();
  assert.equal(recovered, true);
  assert.equal(isScanAudioUnlocked(), true);

  // Rejected resume returns false
  const blockedCtx = new FakeAudioContext("suspended", { rejectResume: true });
  resetAudioContextForTest(() => blockedCtx as unknown as AudioContext);
  const blockedResult = await unlockScanAudio();
  assert.equal(blockedResult, false);
  assert.equal(isScanAudioUnlocked(), false);

  unsub();
  resetAudioContextForTest(null);
});
