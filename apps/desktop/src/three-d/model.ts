import { invoke, isTauri } from "@tauri-apps/api/core";

export const views = ["front", "back", "left", "right"] as const;
export type View = typeof views[number];
export const viewLabels: Record<View, string> = { front: "Front View", back: "Back View", left: "Left View", right: "Right View" };
export type CameraView = View | "top" | "bottom" | "reset";
export type EngineId = "single" | "multi" | "tripo";
export type GenerationMode = EngineId | "mlx-multi";
export type Display = "PBR" | "Textured" | "Solid" | "Wireframe" | "Clay" | "Normals";
export type Format = "glb" | "gltf" | "obj" | "stl" | "ply" | "fbx";

export interface GenerationSettings {
  resolution: number;
  steps: number;
  triangles: number;
  textureSize: number;
  seed: number;
  randomSeed: boolean;
  simplify: boolean;
  holeFill: boolean;
  repair: boolean;
  normals: boolean;
  texture: boolean;
  pbr: boolean;
  quantization: 0 | 4 | 8;
  checkpoint: boolean;
  opaque: boolean;
  removeBackground: boolean;
  multiImage?: boolean;
}

export interface Surface { color: string; metalness: number; roughness: number }
export const surfaces = {
  Original: undefined,
  "White Marble": { color: "#e8e4df", metalness: 0, roughness: 38 },
  "Black Marble": { color: "#242128", metalness: 0, roughness: 30 },
  Bronze: { color: "#976244", metalness: 83, roughness: 36 },
  Gold: { color: "#dcb053", metalness: 92, roughness: 26 },
  Silver: { color: "#c1c8d2", metalness: 92, roughness: 24 },
  Stone: { color: "#9b9489", metalness: 0, roughness: 78 },
  Concrete: { color: "#858485", metalness: 0, roughness: 90 },
  Clay: { color: "#b67960", metalness: 0, roughness: 72 },
  "Custom Color": { color: "#ba81a2", metalness: 0, roughness: 60 },
} satisfies Record<string, Surface | undefined>;
export type SurfaceName = keyof typeof surfaces;

export interface ModelStats {
  vertices: number;
  triangles: number;
  materials: number;
  textures: [number, number][];
  bounds: [number, number, number];
  bytes: number;
}
export interface ModelVersion {
  id: string;
  name: string;
  createdAt: string;
  stats: ModelStats;
}
export interface ModelProject extends ModelVersion {
  schemaVersion: 1;
  engine: EngineId | "imported";
  engineVersion?: string;
  engineRevision?: string;
  seed?: number;
  settings?: GenerationSettings;
  durationSeconds?: number;
  references: Partial<Record<View, string>>;
  conditioningViews?: Partial<Record<View, number | null>>;
  checkpoint?: boolean;
  thumbnail: boolean;
  versions: ModelVersion[];
}
export interface EngineStatus {
  id: EngineId;
  supported: boolean;
  reason: string | null;
  runtimeInstalled: boolean;
  ready: boolean;
  version: string | null;
  revision: string | null;
  integrity: "verified" | "incomplete";
  modelBytes: number;
  resolutions: number[];
  textures: number[];
  checkpoint: boolean;
  quantization: boolean;
}
export interface Host {
  macOS: string;
  memoryBytes: number;
  diskFree: number;
  blender: boolean;
  uv: boolean;
  git: boolean;
  engines: EngineStatus[];
}
export interface Job {
  id: string;
  action: string;
  state: "running" | "cancelling" | "completed" | "failed" | "cancelled";
  phase: string;
  elapsed: number;
  log: string[];
  error: string | null;
  download: { message: string; completed: number; total: number } | null;
  rssBytes: number | null;
  mlxPeakBytes: number | null;
  stageFraction: number | null;
  memoryPressure: string | null;
  result: ModelProject | { project: ModelProject; version: string } | { bytes: number; path: string } | { bytes: number; fileName: string } | null;
}

export const presets = {
  Preview: { resolution: 512, steps: 8, triangles: 50_000, textureSize: 512 },
  Balanced: { resolution: 512, steps: 12, triangles: 100_000, textureSize: 1024 },
  "High Quality": { resolution: 768, steps: 12, triangles: 200_000, textureSize: 2048 },
  Ultra: { resolution: 1024, steps: 16, triangles: 500_000, textureSize: 4096 },
  Statue: { resolution: 512, steps: 12, triangles: 200_000, textureSize: 1024 },
} as const;
export type Preset = keyof typeof presets;

export function presetSettings(preset: Preset, mode: GenerationMode, previous?: GenerationSettings): GenerationSettings {
  const engine = mode === "mlx-multi" ? "single" : mode;
  const settings: Pick<GenerationSettings, "resolution" | "steps" | "triangles" | "textureSize"> = { ...presets[preset] };
  if (engine === "multi") {
    if (settings.resolution === 768) settings.resolution = 1024;
    if (settings.textureSize === 4096) settings.textureSize = 2048;
  }
  if (engine === "tripo") {
    settings.resolution = { Preview: 128, Balanced: 160, "High Quality": 192, Ultra: 256, Statue: 192 }[preset];
    settings.textureSize = Math.min(settings.textureSize, 2048);
  }
  if (mode === "mlx-multi") {
    settings.resolution = 512;
    settings.textureSize = Math.min(settings.textureSize, 1024);
  }
  return { ...settings, randomSeed: previous?.randomSeed ?? true, seed: previous?.seed ?? 42,
    removeBackground: previous?.removeBackground ?? false, simplify: true, holeFill: false,
    repair: engine === "single", normals: engine === "single", texture: true, pbr: true,
    quantization: mode === "mlx-multi" ? 4 : 0, checkpoint: engine === "single", opaque: preset === "Statue",
    ...(mode === "mlx-multi" && { multiImage: true }) };
}

export function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const index = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** index).toFixed(index > 0 ? 1 : 0)} ${["B", "KiB", "MiB", "GiB"][index]}`;
}
export const active = (job: Job | null) => job?.state === "running" || job?.state === "cancelling";
export const native = () => isTauri();
export const localThreeD = () => native() || ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
const webRoot = "/__mlsm/three-d";

async function webRequest(route: string, body: BodyInit, contentType: string) {
  const response = await fetch(webRoot + route, {
    method: "POST",
    headers: { "Content-Type": contentType, "X-MLSM-3D": "1" },
    body,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(error?.error ?? "Start MLSM Studio with npm run dev and open it on localhost.");
  }
  return response;
}

async function webJson<T>(route: string, body: BodyInit, contentType = "application/json"): Promise<T> {
  const result = await webRequest(route, body, contentType);
  if (!result.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Start MLSM Studio with npm run dev and open it on localhost.");
  }
  return (await result.json() as { result: T }).result;
}

const post = <T>(route: string, payload = {}) => webJson<T>(route, JSON.stringify(payload));
export const readHost = () => native() ? invoke<Host>("three_d_read", { action: "status" }) : post<Host>("/read", { action: "status" });
export const readLibrary = () => native() ? invoke<ModelProject[]>("three_d_read", { action: "list" }) : post<ModelProject[]>("/read", { action: "list" });
export const startJob = (request: Record<string, unknown>) => native()
  ? invoke<string>("three_d_start", { request }) : post<string>("/start", request);
export const importGlb = (file: File) => webJson<string>(`/import?name=${encodeURIComponent(file.name)}`, file, "application/octet-stream");
export const readJob = () => native() ? invoke<Job | null>("three_d_job") : post<Job | null>("/job");
export const cancelJob = () => native() ? invoke<void>("three_d_cancel") : post<void>("/cancel");
export const downloadUrl = (id: string) => `${webRoot}/download/${encodeURIComponent(id)}`;

export function downloadExport(id: string, fileName: string) {
  const link = document.createElement("a");
  link.href = downloadUrl(id);
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
}
export const readAsset = async (id: string, asset: string) => native()
  ? invoke<ArrayBuffer>("three_d_asset", { id, asset })
  : (await webRequest("/asset", JSON.stringify({ id, asset }), "application/json")).arrayBuffer();

export function imageMime(name: string) {
  return name.endsWith(".jpg") ? "image/jpeg" : name.endsWith(".webp") ? "image/webp" : "image/png";
}

export function pictureBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}
