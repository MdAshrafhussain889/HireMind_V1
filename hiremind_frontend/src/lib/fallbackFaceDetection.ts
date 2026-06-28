export interface FallbackFace {
  boundingBox: { x: number; y: number; width: number; height: number };
  landmarks?: { type?: string; locations: { x: number; y: number }[] }[];
}

let modelsLoaded = false;
let loadingPromise: Promise<boolean> | null = null;

const MODEL_BASE =
  "https://cdn.jsdelivr.net/npm/face-api.js@0.22.2/weights";

export function ensureModelsLoaded(): Promise<boolean> {
  if (modelsLoaded) return Promise.resolve(true);
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    try {
      const faceapi = await import("face-api.js");
      await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE);
      await faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_BASE);
      modelsLoaded = true;
      return true;
    } catch {
      return false;
    }
  })();

  return loadingPromise;
}

export async function detectFaces(
  input: HTMLVideoElement | HTMLCanvasElement,
): Promise<FallbackFace[]> {
  const faceapi = await import("face-api.js");
  const results = await faceapi
    .detectAllFaces(input, new faceapi.TinyFaceDetectorOptions({ inputSize: 320 }))
    .withFaceLandmarks();

  return results.map((r) => {
    const groups: { type?: string; locations: { x: number; y: number }[] }[] = [];

    if (r.landmarks) {
      const leftEye = (r.landmarks as any).getLeftEye?.();
      const rightEye = (r.landmarks as any).getRightEye?.();
      if (leftEye?.length) {
        groups.push({ type: "eye", locations: leftEye.map((p: any) => ({ x: p.x, y: p.y })) });
      }
      if (rightEye?.length) {
        groups.push({ type: "eye", locations: rightEye.map((p: any) => ({ x: p.x, y: p.y })) });
      }
    }

    return {
      boundingBox: {
        x: r.detection.box.x,
        y: r.detection.box.y,
        width: r.detection.box.width,
        height: r.detection.box.height,
      },
      landmarks: groups.length > 0 ? groups : undefined,
    };
  });
}
