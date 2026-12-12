import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Reading a QR code off the camera (ROADMAP 4.8), in every browser.
 *
 * Frames are drawn onto a canvas and decoded by `jsqr`, a pure-JS decoder: no reliance on the
 * native `BarcodeDetector` (Chrome/Edge only), no WASM, no network. It is loaded only when the
 * camera is opened, so the rest of the app does not carry it.
 *
 * The caller attaches `attachVideo` to its `<video>`; the hook keeps the element, fills it with
 * a camera stream and reads frames out of it.
 *
 * - `phase` says what the screen should show; `error` is a sentence for the person, not a stack.
 * - `onScan` gets each decoded value. The same value is ignored for `REPEAT_GUARD_MS` after it
 *   was reported, so one ticket held in front of the lens is not scanned thirty times a second.
 */

export type ScannerPhase = 'idle' | 'starting' | 'scanning' | 'unsupported' | 'failed';

/** How long the same decoded value is ignored after it was reported once. */
const REPEAT_GUARD_MS = 2_500;
const FRAME_INTERVAL_MS = 200;
/** Frames are scaled down to this width: plenty for a QR held at the door, and fast to decode. */
const FRAME_WIDTH = 640;

/** `false` without camera access: an old browser, or a page not served over HTTPS/localhost. */
export const qrScanningSupported = (): boolean =>
  typeof navigator.mediaDevices?.getUserMedia === 'function';

export interface QrScanner {
  phase: ScannerPhase;
  error?: string;
  /** Put this on the `<video>` that should show the camera. */
  attachVideo: (element: HTMLVideoElement | null) => void;
  start: () => void;
  stop: () => void;
}

export function useQrScanner(onScan: (value: string) => void): QrScanner {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastRef = useRef<{ value: string; at: number } | null>(null);
  const onScanRef = useRef(onScan);
  const [phase, setPhase] = useState<ScannerPhase>(qrScanningSupported() ? 'idle' : 'unsupported');
  const [error, setError] = useState<string | undefined>(undefined);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  const stop = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const element = videoRef.current;
    if (element) element.srcObject = null;
    setPhase((current) => (current === 'unsupported' ? current : 'idle'));
  }, []);

  // Never leave the camera on when the screen goes away.
  useEffect(() => stop, [stop]);

  const start = useCallback(() => {
    if (!qrScanningSupported()) {
      setPhase('unsupported');
      return;
    }
    setPhase('starting');
    setError(undefined);

    const begin = async (): Promise<void> => {
      const [{ default: jsQR }, stream] = await Promise.all([
        import('jsqr'),
        navigator.mediaDevices.getUserMedia({
          // The back camera of a tablet or phone; a laptop simply gives its only one.
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        }),
      ]);
      streamRef.current = stream;
      const element = videoRef.current;
      if (!element) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      element.srcObject = stream;
      await element.play();

      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('No 2D canvas');
      setPhase('scanning');
      timerRef.current = setInterval(() => {
        if (element.readyState < 2 || element.videoWidth === 0) return;
        const scale = Math.min(1, FRAME_WIDTH / element.videoWidth);
        canvas.width = Math.round(element.videoWidth * scale);
        canvas.height = Math.round(element.videoHeight * scale);
        context.drawImage(element, 0, 0, canvas.width, canvas.height);
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const value = jsQR(frame.data, frame.width, frame.height, {
          inversionAttempts: 'dontInvert',
        })?.data.trim();
        if (!value) return;
        const last = lastRef.current;
        const now = Date.now();
        if (last && last.value === value && now - last.at < REPEAT_GUARD_MS) return;
        lastRef.current = { value, at: now };
        onScanRef.current(value);
      }, FRAME_INTERVAL_MS);
    };

    begin().catch((cause: unknown) => {
      stop();
      setPhase('failed');
      setError(
        cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? 'Trình duyệt chưa được phép dùng camera. Hãy cấp quyền rồi thử lại.'
          : 'Không mở được camera. Bạn vẫn có thể nhập mã vé bằng tay.',
      );
    });
  }, [stop]);

  const attachVideo = useCallback((element: HTMLVideoElement | null) => {
    videoRef.current = element;
  }, []);

  return { phase, error, attachVideo, start, stop };
}
