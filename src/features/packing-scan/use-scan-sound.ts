"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import {
  SCAN_SOUND_STORAGE_KEY,
  isScanAudioUnlocked,
  playScanSuccessSound,
  readSoundPreference,
  subscribeScanAudioState,
  unlockScanAudio,
  writeSoundPreference,
} from "./scan-sound";

const prefListeners = new Set<() => void>();

function emptySubscribe() {
  return () => {};
}

function subscribeSoundPref(listener: () => void) {
  prefListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SCAN_SOUND_STORAGE_KEY) {
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    prefListeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function subscribeAudioUnlocked(listener: () => void) {
  const unsubAudio = subscribeScanAudioState(() => listener());
  const onVisibility = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      listener();
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  return () => {
    unsubAudio();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibility);
    }
  };
}

function getSoundSnapshot() {
  return readSoundPreference();
}

function getServerSoundSnapshot() {
  return true;
}

function getUnlockedSnapshot() {
  return isScanAudioUnlocked();
}

function getServerUnlockedSnapshot() {
  return false;
}

export function useScanSound() {
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const soundOn = useSyncExternalStore(subscribeSoundPref, getSoundSnapshot, getServerSoundSnapshot);
  const audioUnlocked = useSyncExternalStore(
    subscribeAudioUnlocked,
    getUnlockedSnapshot,
    getServerUnlockedSnapshot,
  );

  useEffect(() => {
    if (!soundOn || audioUnlocked) return;

    const handleGesture = () => {
      void unlockScanAudio();
    };

    window.addEventListener("pointerdown", handleGesture, { capture: true, passive: true });
    window.addEventListener("keydown", handleGesture, { capture: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", handleGesture, { capture: true });
      window.removeEventListener("keydown", handleGesture, { capture: true });
    };
  }, [soundOn, audioUnlocked]);

  const activateAudio = useCallback(() => {
    void unlockScanAudio().then((ok) => {
      if (ok) playScanSuccessSound();
    });
  }, []);

  const toggleSound = useCallback(() => {
    const next = !readSoundPreference();
    writeSoundPreference(next);
    for (const listener of prefListeners) {
      listener();
    }
    if (next) {
      void unlockScanAudio().then((ok) => {
        if (ok) playScanSuccessSound();
      });
    }
  }, []);

  return {
    soundOn,
    audioUnlocked,
    showAudioBanner: mounted && soundOn && !audioUnlocked,
    toggleSound,
    activateAudio,
  };
}
