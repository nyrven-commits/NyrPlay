import { useEffect, useRef } from 'react';

export function buildAudioOutputSignature(devices: ReadonlyArray<Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'groupId' | 'label'>>): string {
  return devices
    .filter((d) => d.kind === 'audiooutput')
    .map((d) => `${d.deviceId || ''}|${d.groupId || ''}|${d.label || ''}`)
    .sort()
    .join(';;');
}

export interface UseHeadsetAutoPauseOptions {
  isPlaying: boolean;
  onAutoPause: () => void;
  debounceMs?: number;
}

/**
 * Monitors audio output device changes (headset plugged in or unplugged,
 * Bluetooth audio connected or disconnected) and immediately pauses active playback.
 */
export function useHeadsetAutoPause({
  isPlaying,
  onAutoPause,
  debounceMs = 150,
}: UseHeadsetAutoPauseOptions): void {
  const isPlayingRef = useRef(isPlaying);
  const onAutoPauseRef = useRef(onAutoPause);
  const lastSignatureRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    onAutoPauseRef.current = onAutoPause;
  }, [onAutoPause]);

  useEffect(() => {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    if (!mediaDevices || typeof mediaDevices.addEventListener !== 'function') {
      return;
    }

    let disposed = false;

    const readSignature = async (): Promise<string | null> => {
      if (typeof mediaDevices.enumerateDevices !== 'function') return null;
      try {
        const list = await mediaDevices.enumerateDevices();
        return buildAudioOutputSignature(list);
      } catch {
        return null;
      }
    };

    // Capture initial output signature on mount so first event compares against baseline.
    void readSignature().then((sig) => {
      if (!disposed) {
        lastSignatureRef.current = sig;
      }
    });

    const handleDeviceChange = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(async () => {
        timerRef.current = null;
        if (disposed) return;

        const nextSig = await readSignature();
        const prevSig = lastSignatureRef.current;
        lastSignatureRef.current = nextSig;

        // If device enumeration is blocked/identical on WebView, still treat a real
        // OS devicechange event while playing as an audio route change unless both
        // signatures are non-empty and definitely unchanged.
        const definitelyUnchanged =
          typeof prevSig === 'string' &&
          prevSig.length > 0 &&
          typeof nextSig === 'string' &&
          nextSig === prevSig;

        if (!definitelyUnchanged && isPlayingRef.current) {
          onAutoPauseRef.current();
        }
      }, debounceMs);
    };

    mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      disposed = true;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [debounceMs]);
}
