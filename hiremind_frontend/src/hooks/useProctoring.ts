"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { ensureModelsLoaded, detectFaces } from "@/lib/fallbackFaceDetection";

type FaceDetectorCtor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<
    {
      boundingBox?: DOMRectReadOnly;
      landmarks?: { type?: string; locations?: { x: number; y: number }[] }[];
    }[]
  >;
};

declare global {
  interface Window {
    FaceDetector?: FaceDetectorCtor;
  }
}

export interface ProctoringState {
  cameraReady: boolean;
  detectorReady: boolean;
  faceCount: number | null;
  eyeSignal: "ok" | "missing" | "unsupported";
  lastEvent: string | null;
  error: string | null;
  proctoringActive: boolean;
  fullscreenExitCount: number;
  audioLevel: number;
}

const emptyState: ProctoringState = {
  cameraReady: false,
  detectorReady: false,
  faceCount: null,
  eyeSignal: "unsupported",
  lastEvent: null,
  error: null,
  proctoringActive: false,
  fullscreenExitCount: 0,
  audioLevel: 0,
};

const RATE_LIMIT_MS = 8000;
const FACE_SCAN_INTERVAL = 3500;
const BASE_SNAPSHOT_INTERVAL = 30000;
const EVENT_SNAPSHOT_INTERVAL = 10000;
const AUDIO_CHECK_INTERVAL = 2000;
const DEVTOOLS_CHECK_INTERVAL = 4000;
const FULLSCREEN_RELOCK_DELAY = 1500;
const CAMERA_RETRY_DELAYS = [0, 2000, 5000, 10000];
const DEVTOOLS_SIZE_THRESHOLD = 160;

const BLOCKED_KEYS: Record<string, string[]> = {
  F12: ["F12"],
  "Ctrl+Shift+I": ["I"],
  "Ctrl+Shift+C": ["C"],
  "Ctrl+Shift+J": ["J"],
  "Ctrl+U": ["U"],
  "Ctrl+S": ["S"],
  "Ctrl+P": ["P"],
};

function isDevToolsSizeOpen(): boolean {
  const widthDiff = Math.abs((window.outerWidth ?? screen.width) - window.innerWidth);
  const heightDiff = Math.abs((window.outerHeight ?? screen.height) - window.innerHeight);
  return widthDiff > DEVTOOLS_SIZE_THRESHOLD || heightDiff > DEVTOOLS_SIZE_THRESHOLD;
}

export function useProctoring(
  enabled: boolean,
  attemptId: string,
  token: string,
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastLoggedRef = useRef<Record<string, number>>({});
  const fullscreenExitCountRef = useRef(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const audioAnalyserRef = useRef<AnalyserNode | null>(null);
  const audioDataRef = useRef<Uint8Array | null>(null);
  const devtoolsWasOpenRef = useRef(false);

  const [state, setState] = useState<ProctoringState>(emptyState);

  const derive = (prev: ProctoringState): ProctoringState => ({
    ...prev,
    proctoringActive:
      prev.cameraReady &&
      prev.detectorReady &&
      prev.faceCount !== null &&
      prev.faceCount > 0 &&
      prev.eyeSignal === "ok",
  });

  const captureSnapshot = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return undefined;

    const canvas = canvasRef.current ?? document.createElement("canvas");
    canvasRef.current = canvas;
    canvas.width = 360;
    canvas.height = Math.round((video.videoHeight / video.videoWidth) * canvas.width);
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.62);
  }, []);

  const logEvent = useCallback(
    async (eventType: string, metadata?: Record<string, unknown>, includeSnapshot = true) => {
      if (!enabled || !attemptId || !token) return;

      const key = `${eventType}:${metadata?.signal ?? ""}`;
      const now = Date.now();
      if (now - (lastLoggedRef.current[key] ?? 0) < RATE_LIMIT_MS) return;
      lastLoggedRef.current[key] = now;

      try {
        await api.logProctorEvent(token, {
          session_id: attemptId,
          event_type: eventType,
          timestamp: new Date().toISOString(),
          metadata,
          frame_snapshot: includeSnapshot ? captureSnapshot() : undefined,
        });
        setState((prev) => ({ ...prev, lastEvent: eventType }));
      } catch {
        // Proctoring must never block the assessment.
      }
    },
    [attemptId, captureSnapshot, enabled, token],
  );

  const requestFullscreenSafe = useCallback(() => {
    try {
      document.documentElement.requestFullscreen?.().catch(() => undefined);
    } catch {
      // Silent
    }
  }, []);

  useEffect(() => {
    if (!enabled || !attemptId || !token) return;

    let cancelled = false;
    let scanTimer: ReturnType<typeof setInterval> | undefined;
    let snapshotTimer: ReturnType<typeof setInterval> | undefined;
    let audioTimer: ReturnType<typeof setInterval> | undefined;
    let devtoolsTimer: ReturnType<typeof setInterval> | undefined;
    let fullscreenRelockTimer: ReturnType<typeof setTimeout> | undefined;
    let cameraRetryCount = 0;

    const safeLog = (type: string, meta?: Record<string, unknown>, snap?: boolean) => {
      if (!cancelled) logEvent(type, meta, snap);
    };

    async function startCamera() {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
          audio: true,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;

        const videoTrack = stream.getVideoTracks()[0];
        const audioTrack = stream.getAudioTracks()[0];

        if (videoTrack && videoRef.current) {
          const videoStream = new MediaStream([videoTrack]);
          videoRef.current.srcObject = videoStream;
          await videoRef.current.play().catch(() => undefined);
        }

        if (audioTrack) {
          try {
            const audioCtx = new AudioContext();
            audioContextRef.current = audioCtx;
            const source = audioCtx.createMediaStreamSource(new MediaStream([audioTrack]));
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            audioAnalyserRef.current = analyser;
            audioDataRef.current = new Uint8Array(analyser.frequencyBinCount);
          } catch {
            // Audio monitoring unavailable
          }
        }

        let nativeDetector: {
          detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<{
            boundingBox?: DOMRectReadOnly;
            landmarks?: { type?: string; locations?: { x: number; y: number }[] }[];
          }[]>;
        } | null = null;
        try {
          nativeDetector = window.FaceDetector
            ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 })
            : null;
        } catch {
          nativeDetector = null;
        }

        let detectorReady = Boolean(nativeDetector);
        let useFallback = false;

        if (!nativeDetector) {
          const loaded = await ensureModelsLoaded();
          if (loaded) {
            detectorReady = true;
            useFallback = true;
          }
        }

        setState((prev) => derive({
          ...prev,
          cameraReady: true,
          detectorReady,
          error: detectorReady ? null : "Face detection is not supported in this browser.",
        }));

        cameraRetryCount = 0;

        if (detectorReady) {
          const scanFn = async () => {
            const video = videoRef.current;
            if (!video || video.readyState < 2) return;
            try {
              let faceCount = 0;
              let landmarks: { type?: string; locations: { x: number; y: number }[] }[] = [];

              if (useFallback) {
                const fallbackFaces = await detectFaces(video);
                faceCount = fallbackFaces.length;
                landmarks = fallbackFaces[0]?.landmarks ?? [];
              } else if (nativeDetector) {
                const nativeFaces = await nativeDetector.detect(video);
                faceCount = nativeFaces.length;
                landmarks = (nativeFaces[0]?.landmarks ?? []) as { type?: string; locations: { x: number; y: number }[] }[];
              }

              const hasEyeLandmark = landmarks.some((item) =>
                String(item.type ?? "").toLowerCase().includes("eye"),
              );

              setState((prev) => derive({
                ...prev,
                faceCount,
                eyeSignal: hasEyeLandmark ? "ok" : "missing",
              }));

              if (faceCount === 0) {
                safeLog("face_missing", { signal: "face_detection", face_count: 0 });
              } else if (faceCount > 1) {
                safeLog("multi_face", { signal: "face_detection", face_count: faceCount });
              } else if (!hasEyeLandmark) {
                safeLog("other", { signal: "eye_tracking", detail: "eye landmarks unavailable" });
              }
            } catch {
              setState((prev) => derive({
                ...prev,
                detectorReady: false,
                error: "Face detector stopped responding.",
              }));
            }
          };

          scanTimer = setInterval(scanFn, FACE_SCAN_INTERVAL);
        }

        snapshotTimer = setInterval(() => {
          safeLog("other", { signal: "snapshot", detail: "periodic webcam snapshot" });
        }, BASE_SNAPSHOT_INTERVAL);

        if (audioTrack && audioAnalyserRef.current && audioDataRef.current) {
          audioTimer = setInterval(() => {
            const analyser = audioAnalyserRef.current;
            const dataArray = audioDataRef.current;
            if (!analyser || !dataArray) return;
            analyser.getByteTimeDomainData(dataArray);
            let max = 0;
            for (let i = 0; i < dataArray.length; i++) {
              const v = Math.abs(dataArray[i] - 128);
              if (v > max) max = v;
            }
            const level = max / 128;
            setState((prev) => ({ ...prev, audioLevel: level }));
            if (level > 0.3) {
              safeLog("audio_anomaly", { signal: "audio", level: Math.round(level * 100) / 100 });
            }
          }, AUDIO_CHECK_INTERVAL);
        }
      } catch {
        setState((prev) => derive({
          ...prev,
          error: "Camera permission was denied or unavailable.",
        }));
        safeLog("face_missing", { signal: "camera", detail: "camera unavailable" }, false);

        if (cameraRetryCount < CAMERA_RETRY_DELAYS.length - 1) {
          cameraRetryCount += 1;
          const delay = CAMERA_RETRY_DELAYS[cameraRetryCount];
          if (!cancelled) {
            setTimeout(startCamera, delay);
          }
        }
      }
    }

    function onVisibility() {
      if (document.hidden) {
        safeLog("tab_switch", { signal: "visibility" });
      }
    }

    function onWindowBlur() {
      safeLog("window_blur", { signal: "window_blur" });
    }

    function onFullscreen() {
      if (!document.fullscreenElement) {
        const count = fullscreenExitCountRef.current + 1;
        fullscreenExitCountRef.current = count;
        setState((prev) => ({ ...prev, fullscreenExitCount: count }));
        safeLog("fullscreen_exit", { signal: "fullscreen", exit_count: count });

        if (!cancelled) {
          if (fullscreenRelockTimer) clearTimeout(fullscreenRelockTimer);
          fullscreenRelockTimer = setTimeout(() => {
            requestFullscreenSafe();
            if (count >= 3) {
              safeLog("other", {
                signal: "fullscreen_escalation",
                detail: "repeated fullscreen exits",
                exit_count: count,
              });
            }
          }, FULLSCREEN_RELOCK_DELAY);
        }
      }
    }

    function onCopy(e: ClipboardEvent) {
      e.preventDefault();
      safeLog("copy_paste", { signal: "copy" });
    }

    function onPaste(e: ClipboardEvent) {
      e.preventDefault();
      safeLog("copy_paste", { signal: "paste" });
    }

    function onCut(e: ClipboardEvent) {
      e.preventDefault();
      safeLog("copy_paste", { signal: "cut" });
    }

    function onContextMenu(e: MouseEvent) {
      e.preventDefault();
    }

    function onKeyDown(e: KeyboardEvent) {
      const ctrl = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;

      if (e.key === "F12") {
        e.preventDefault();
        safeLog("devtools_opened", { signal: "keyboard", key: "F12" });
        return;
      }

      if (ctrl && shift) {
        const blocked = ["I", "C", "J"];
        if (blocked.includes(e.key.toUpperCase())) {
          e.preventDefault();
          safeLog("devtools_opened", { signal: "keyboard", key: `Ctrl+Shift+${e.key.toUpperCase()}` });
          return;
        }
      }

      if (ctrl) {
        const blocked = ["U", "S", "P"];
        if (blocked.includes(e.key.toUpperCase())) {
          e.preventDefault();
          const eventType = e.key.toUpperCase() === "U" ? "devtools_opened" : "other";
          const detail = e.key.toUpperCase() === "U"
            ? "view_source"
            : e.key.toUpperCase() === "S"
            ? "save_page"
            : "print_page";
          safeLog(eventType, { signal: "keyboard", key: `Ctrl+${e.key.toUpperCase()}`, detail });
        }
      }
    }

    function checkDevTools() {
      const wasOpen = devtoolsWasOpenRef.current;
      const isOpen = isDevToolsSizeOpen();

      if (isOpen && !wasOpen) {
        devtoolsWasOpenRef.current = true;
        safeLog("devtools_opened", { signal: "size_detection" });
      } else if (!isOpen && wasOpen) {
        devtoolsWasOpenRef.current = false;
      }
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onWindowBlur);
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("cut", onCut);
    document.addEventListener("contextmenu", onContextMenu);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", checkDevTools);
    devtoolsTimer = setInterval(checkDevTools, DEVTOOLS_CHECK_INTERVAL);

    startCamera();

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onWindowBlur);
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", checkDevTools);

      if (scanTimer) clearInterval(scanTimer);
      if (snapshotTimer) clearInterval(snapshotTimer);
      if (audioTimer) clearInterval(audioTimer);
      if (devtoolsTimer) clearInterval(devtoolsTimer);
      if (fullscreenRelockTimer) clearTimeout(fullscreenRelockTimer);

      if (audioContextRef.current) {
        audioContextRef.current.close().catch(() => undefined);
        audioContextRef.current = null;
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [attemptId, enabled, logEvent, token, requestFullscreenSafe]);

  return { videoRef, state, requestFullscreen: requestFullscreenSafe };
}
