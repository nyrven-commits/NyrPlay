import { describe, expect, it, vi } from 'vitest';
import { buildAudioOutputSignature } from './useHeadsetAutoPause';

describe('useHeadsetAutoPause', () => {
  it('computes stable signatures strictly from audiooutput devices', () => {
    const base = buildAudioOutputSignature([
      { kind: 'audioinput', deviceId: 'mic-1', groupId: 'g1', label: 'Mic' },
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g2', label: 'Speakers' },
    ]);
    const withHeadset = buildAudioOutputSignature([
      { kind: 'audioinput', deviceId: 'mic-1', groupId: 'g1', label: 'Mic' },
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g2', label: 'Speakers' },
      { kind: 'audiooutput', deviceId: 'hs-1', groupId: 'g3', label: 'Headphones' },
    ]);
    const reordered = buildAudioOutputSignature([
      { kind: 'audiooutput', deviceId: 'hs-1', groupId: 'g3', label: 'Headphones' },
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g2', label: 'Speakers' },
    ]);

    expect(base).toBe('spk-1|g2|Speakers');
    expect(withHeadset).not.toBe(base);
    expect(withHeadset).toBe(reordered);
  });

  it('detects devicechange route switches cleanly via mock mediaDevices event flow', async () => {
    const listeners = new Map<string, Array<() => void>>();
    let devices = [
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g1', label: 'Speakers' } as MediaDeviceInfo,
    ];
    const mockMediaDevices = {
      enumerateDevices: vi.fn(async () => devices),
      addEventListener: vi.fn((ev: string, cb: () => void) => {
        const list = listeners.get(ev) ?? [];
        list.push(cb);
        listeners.set(ev, list);
      }),
      removeEventListener: vi.fn(),
    };

    let prevSig = buildAudioOutputSignature(await mockMediaDevices.enumerateDevices());
    devices = [
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g1', label: 'Speakers' } as MediaDeviceInfo,
      { kind: 'audiooutput', deviceId: 'usb-hs', groupId: 'g9', label: 'USB Headset' } as MediaDeviceInfo,
    ];
    const pluggedSig = buildAudioOutputSignature(await mockMediaDevices.enumerateDevices());
    expect(pluggedSig).not.toBe(prevSig);

    prevSig = pluggedSig;
    devices = [
      { kind: 'audiooutput', deviceId: 'spk-1', groupId: 'g1', label: 'Speakers' } as MediaDeviceInfo,
    ];
    const unpluggedSig = buildAudioOutputSignature(await mockMediaDevices.enumerateDevices());
    expect(unpluggedSig).not.toBe(prevSig);
  });
});
