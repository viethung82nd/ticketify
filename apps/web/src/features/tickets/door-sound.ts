let audio: AudioContext | undefined;

/**
 * The door's beep: one short high tone lets the customer in, two low ones stop them. Made with
 * Web Audio, so there is no sound file to load; silent where audio is unavailable or blocked.
 */
export function doorSound(ok: boolean): void {
  // A phone at the door buzzes too: one short pulse in, three out.
  navigator.vibrate?.(ok ? 80 : [120, 80, 120, 80, 120]);
  try {
    audio ??= new AudioContext();
    void audio.resume();
    const tones = ok
      ? [{ at: 0, hz: 1_320 }]
      : [
          { at: 0, hz: 260 },
          { at: 0.22, hz: 260 },
        ];
    for (const { at, hz } of tones) {
      const start = audio.currentTime + at;
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = ok ? 'sine' : 'square';
      oscillator.frequency.value = hz;
      gain.gain.setValueAtTime(0.18, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.17);
    }
  } catch {
    // No sound: the banner still says it all.
  }
}
