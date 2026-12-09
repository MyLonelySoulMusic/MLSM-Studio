import { isTauri } from "@tauri-apps/api/core";
import { create } from "zustand";
import {
  cancelSongPlayerJob, getSongPlayerJob, isSongPlayerJobTerminal, startSongPlayerJob,
  type SongPlayerJobSnapshot,
} from "../services/song-player-native";
import { beginTask } from "../services/task-history";

type Settings = { youtubeUrl: string; resolution: number; fps: number; delaySeconds: number; startAt: number; outputDirectory: string };
type PendingFile = { id: string; name: string };
type LocalJob = SongPlayerJobSnapshot & { files: PendingFile[] };

export interface PlaylistResult {
  saved: number;
  failed: number;
  total: number;
  rateLimited: boolean;
  outputDirectory?: string;
  failures: Array<{ index: number; title: string; error: string }>;
}

const route = "/__mlsm/youtube-playlist/jobs";
const pendingJobKey = "mlsm.youtube-playlist.pending-job";
const headers = { "Content-Type": "application/json", "X-MLSM-YouTube-Playlist": "1" };

class LocalJobError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function rememberedJob() {
  try { return localStorage.getItem(pendingJobKey); }
  catch { return null; }
}

function rememberJob(id: string | null) {
  try {
    if (id) localStorage.setItem(pendingJobKey, id);
    else localStorage.removeItem(pendingJobKey);
  } catch { /* The current session can still save the batch. */ }
}

export function playlistUrl(input: string): string | null {
  try {
    const url = new URL(input.trim());
    const lists = url.searchParams.getAll("list");
    const youtube = ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"].includes(url.hostname);
    const validPath = youtube && (["/playlist", "/watch"].includes(url.pathname) || url.pathname.startsWith("/shorts/"))
      || url.hostname === "youtu.be" && /^\/[\w-]{11}$/.test(url.pathname);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && validPath
      && lists.length === 1 && /^[\w-]{2,128}$/.test(lists[0]!)
      ? `https://www.youtube.com/playlist?list=${lists[0]}` : null;
  } catch {
    return null;
  }
}

async function localJob(path: string, method = "GET", data?: object): Promise<LocalJob> {
  const response = await fetch(path, { method, headers, ...(data ? { body: JSON.stringify(data) } : {}) });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Avvia MLSM Studio con il launcher locale. / Open MLSM Studio with the local launcher.");
  }
  const snapshot = await response.json();
  if (!response.ok) throw new LocalJobError(snapshot.error, response.status);
  return snapshot;
}

async function writeVideo(directory: FileSystemDirectoryHandle, jobId: string, file: PendingFile) {
  const url = `${route}/${jobId}/files/${file.id}`;
  const response = await fetch(url, { headers });
  if (!response.ok || !response.body) {
    throw new Error(`MP4 non disponibile / MP4 unavailable: ${file.name}`);
  }
  const reader = response.body.getReader();
  try {
    let name = file.name;
    try {
      await directory.getFileHandle(name);
      name = `${name.slice(0, -4)} - ${jobId.slice(0, 8)}.mp4`;
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
    }
    const handle = await directory.getFileHandle(name, { create: true });
    const output = await handle.createWritable();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        await output.write(value);
      }
      await output.close();
    } catch (error) {
      await output.abort?.().catch(() => undefined);
      throw error;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  await localJob(url, "DELETE");
}

function jobError(error: SongPlayerJobSnapshot["error"]) {
  return typeof error === "string" ? error : error?.message ?? "Download failed";
}

export const usePlaylistDownload = create<{
  settings: Settings;
  directory: FileSystemDirectoryHandle | null;
  job: SongPlayerJobSnapshot | null;
  pendingJobId: string | null;
  savedOnDisk: number;
  result: PlaylistResult | null;
  busy: boolean;
  cancelling: boolean;
  error: string | null;
  update: (settings: Partial<Settings>) => void;
  setDirectory: (directory: FileSystemDirectoryHandle) => void;
  clearError: () => void;
  start: (resume?: boolean) => Promise<void>;
  cancel: () => Promise<void>;
}>((set, get) => ({
  settings: { youtubeUrl: "", resolution: 1080, fps: 30, delaySeconds: 30, startAt: 1, outputDirectory: "" },
  directory: null,
  job: null,
  pendingJobId: rememberedJob(),
  savedOnDisk: 0,
  result: null,
  busy: false,
  cancelling: false,
  error: null,
  update: settings => set(state => ({ settings: { ...state.settings, ...settings } })),
  setDirectory: directory => set({ directory }),
  clearError: () => set({ error: null }),
  async start(resume = false) {
    const { settings, busy, pendingJobId, directory } = get();
    const native = isTauri();
    const youtubeUrl = playlistUrl(settings.youtubeUrl);
    const previous = !native && resume ? pendingJobId : null;
    if (busy || (!previous && !youtubeUrl) || (!native && !directory)) return;
    if (!native && pendingJobId && !resume) return;
    set({ busy: true, job: null, result: null, error: null, ...(!resume ? { savedOnDisk: 0 } : {}) });
    const finish = beginTask("YouTube Playlist");
    try {
      const { resolution, fps, delaySeconds, startAt, outputDirectory } = settings;
      const request = { youtubeUrl: youtubeUrl!, resolution, fps, delaySeconds, startAt };
      let job: SongPlayerJobSnapshot | LocalJob;
      let output: FileSystemDirectoryHandle | null = null;
      if (native) {
        job = await startSongPlayerJob({ ...request, kind: "downloadPlaylist", outputDirectory });
      } else {
        job = previous ? await localJob(`${route}/${previous}`) : await localJob(route, "POST", request);
        rememberJob(job.jobId);
        set({ pendingJobId: job.jobId, job });
        output = directory;
      }
      while (true) {
        set({ job });
        if (output && "files" in job) {
          for (const file of job.files) {
            await writeVideo(output, job.jobId, file);
            set(state => ({ savedOnDisk: state.savedOnDisk + 1 }));
          }
        }
        if (isSongPlayerJobTerminal(job.status)) break;
        await new Promise(resolve => setTimeout(resolve, 600));
        job = native ? await getSongPlayerJob(job.jobId) : await localJob(`${route}/${job.jobId}`);
      }
      if (output) {
        rememberJob(null);
        set({ pendingJobId: null });
      }
      if (job.status === "cancelled") {
        finish("cancelled");
      } else if (job.status === "failed" || !job.result) {
        throw new Error(jobError(job.error));
      } else {
        const result = job.result as unknown as PlaylistResult;
        set({ result, savedOnDisk: result.saved });
        const detail = `MP4 ${result.saved}/${result.total}${result.rateLimited ? " · HTTP 429" : ""}`;
        finish(result.saved > 0 ? "completed" : "failed", detail);
      }
    } catch (error) {
      if (error instanceof LocalJobError && error.status === 404 && previous && !get().job) {
        rememberJob(null);
        set({ pendingJobId: null });
      }
      const message = error instanceof Error ? error.message : String(error);
      set({ error: message });
      finish("failed", message);
    } finally {
      set({ busy: false, cancelling: false });
    }
  },
  async cancel() {
    const { job, cancelling } = get();
    if (!job || cancelling || isSongPlayerJobTerminal(job.status)) return;
    set({ cancelling: true });
    try {
      if (isTauri()) await cancelSongPlayerJob(job.jobId);
      else await localJob(`${route}/${job.jobId}`, "DELETE");
    } catch (error) {
      set({ cancelling: false, error: error instanceof Error ? error.message : String(error) });
    }
  },
}));
