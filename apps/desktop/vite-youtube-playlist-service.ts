import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pipeline } from "node:stream/promises";
import type { Plugin } from "vite";
import type { SongPlayerJobSnapshot } from "./src/services/song-player-native";
import { songPlayerVocalRuntimePaths } from "./vite-song-player-vocals-service";

type FileEntry = { id: string; name: string };
type ActiveJob = { snapshot: SongPlayerJobSnapshot; child: ChildProcess; finished: Promise<void> };

function isLocalRequest(request: IncomingMessage) {
  const host = request.headers.host ?? "";
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "")
    && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    && (!request.headers.origin || request.headers.origin === `http://${host}`)
    && (!request.headers["sec-fetch-site"] || request.headers["sec-fetch-site"] === "same-origin")
    && request.headers["x-mlsm-youtube-playlist"] === "1";
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

function stopWorker(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const stop = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    stop.on("error", () => child.kill());
    stop.on("exit", code => { if (code !== 0) child.kill(); });
  } else {
    try { process.kill(-child.pid, "SIGKILL"); }
    catch { child.kill("SIGKILL"); }
  }
}

function applicationData() {
  const home = homedir();
  if (process.platform === "darwin") return join(home, "Library", "Application Support");
  if (process.platform === "win32") return process.env.LOCALAPPDATA || join(home, "AppData", "Local");
  return process.env.XDG_DATA_HOME || join(home, ".local", "share");
}

async function listFiles(directory: string): Promise<FileEntry[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries.flatMap(entry => {
    const match = /^(\d+) - .+ \[[\w-]{11}\]\.mp4$/u.exec(entry.name);
    return entry.isFile() && match ? [{ id: match[1]!, name: entry.name }] : [];
  }).sort((a, b) => Number(a.id) - Number(b.id));
}

async function saveSnapshot(root: string, snapshot: SongPlayerJobSnapshot) {
  const temporary = join(root, "job.tmp");
  await writeFile(temporary, JSON.stringify(snapshot), { mode: 0o600 });
  await rename(temporary, join(root, "job.json"));
}

export function localYoutubePlaylistService(storage = join(applicationData(), "studio.dynamicsound.animation", "youtube-playlist")): Plugin {
  const paths = songPlayerVocalRuntimePaths();
  let active: ActiveJob | undefined;
  let starting = false;
  let closing = false;

  async function currentSnapshot(id: string, root: string): Promise<SongPlayerJobSnapshot | null> {
    if (active?.snapshot.jobId === id) return active.snapshot;
    try {
      const snapshot: SongPlayerJobSnapshot = JSON.parse(await readFile(join(root, "job.json"), "utf8"));
      if (snapshot.status === "running") return { ...snapshot, status: "cancelled" };
      return snapshot;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  return {
    name: "mlsm-youtube-playlist",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__mlsm/youtube-playlist", async (request, response) => {
        if (!isLocalRequest(request)) return json(response, 403, { error: "Local Studio requests only." });
        const path = request.url?.split("?")[0];
        try {
          if (path === "/jobs" && request.method === "POST") {
            if (closing || starting || active) return json(response, 409, { error: "A playlist is already being processed." });
            let body = "";
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              body += String(chunk);
              if (body.length > 4096) return json(response, 413, { error: "Request too large." });
            }
            let input;
            try { input = JSON.parse(body); }
            catch { return json(response, 400, { error: "Invalid JSON request." }); }
            if (!input || typeof input.youtubeUrl !== "string"
                || ![input.resolution, input.fps, input.delaySeconds, input.startAt].every(Number.isInteger)) {
              return json(response, 400, { error: "Invalid playlist settings." });
            }
            if (closing || starting || active) return json(response, 409, { error: "A playlist is already being processed." });

            starting = true;
            const jobId = randomUUID();
            const root = join(storage, jobId);
            const files = join(root, "files");
            try {
              await access(paths.python).catch(() => { throw new Error("Runtime Song Player: npm run song-player:setup"); });
              await mkdir(files, { recursive: true, mode: 0o700 });
              const snapshot: SongPlayerJobSnapshot = { jobId, status: "running", progress: 0 };
              await saveSnapshot(root, snapshot);
              if (closing) throw new Error("Studio is shutting down.");

              const { youtubeUrl, resolution, fps, delaySeconds, startAt } = input;
              const child = spawn(paths.python, ["-X", "utf8", paths.worker], {
                cwd: paths.projectRoot, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
                detached: process.platform !== "win32",
                env: { ...process.env, MLSM_PLAYLIST_NODE: process.execPath },
              });
              child.stdin.on("error", () => { /* The exit handler reports startup failures. */ });
              child.stderr.resume();
              child.stdin.end(JSON.stringify({
                action: "downloadPlaylist", protocolVersion: 1, jobRoot: root, outputDirectory: files, awaitDelivery: true,
                youtubeUrl, resolution, fps, delaySeconds, startAt,
              }) + "\n");
              const lines = createInterface({ input: child.stdout });
              lines.on("line", line => {
                try {
                  const event = JSON.parse(line);
                  if (event.protocolVersion !== 1) return;
                  if (event.type === "progress") {
                    snapshot.progress = Math.max(snapshot.progress ?? 0, event.progress);
                    snapshot.message = event.message;
                  }
                  if (event.type === "result") {
                    const result = { ...event.result };
                    delete result.outputDirectory;
                    snapshot.result = result;
                  }
                  if (event.type === "error") snapshot.error = event.error;
                } catch { /* An incomplete worker response is reported on exit. */ }
              });
              child.on("error", error => { snapshot.error = error.message; });

              const finished = new Promise<void>(resolve => {
                child.once("close", async code => {
                  if (snapshot.status !== "cancelled") {
                    snapshot.status = code === 0 && snapshot.result ? "completed" : "failed";
                    if (snapshot.status === "completed" && !snapshot.result?.rateLimited) snapshot.progress = 1;
                    if (snapshot.status === "failed") snapshot.error ??= "Playlist worker did not return a result.";
                  }
                  try {
                    await saveSnapshot(root, snapshot);
                    await rm(join(root, "staging"), { recursive: true, force: true });
                    await rm(join(files, ".incomplete.mp4"), { force: true });
                  } catch (error) {
                    server.config.logger.error(`[YouTube Playlist] ${String(error)}`);
                  } finally {
                    active = undefined;
                    resolve();
                  }
                });
              });
              active = { snapshot, child, finished };
              return json(response, 202, { ...snapshot, files: [] });
            } catch (error) {
              await rm(root, { recursive: true, force: true }).catch(() => undefined);
              throw error;
            } finally {
              starting = false;
            }
          }
          const route = path?.match(/^\/jobs\/([\da-f-]{36})(?:\/files\/(\d{4,}))?$/);
          if (!route) return json(response, 404, { error: "Playlist job unavailable." });
          const id = route[1]!;
          const fileId = route[2];
          const root = join(storage, id);
          const snapshot = await currentSnapshot(id, root);
          if (!snapshot) return json(response, 404, { error: "Playlist job unavailable." });
          const directory = join(root, "files");
          if (!fileId && request.method === "GET") return json(response, 200, { ...snapshot, files: await listFiles(directory) });
          if (!fileId && request.method === "DELETE") {
            if (active?.snapshot === snapshot && snapshot.status === "running") {
              snapshot.status = "cancelled";
              stopWorker(active.child);
              await active.finished;
            }
            return json(response, 200, { ...snapshot, files: await listFiles(directory) });
          }
          if (fileId && (request.method === "GET" || request.method === "DELETE")) {
            const file = (await listFiles(directory)).find(entry => entry.id === fileId);
            if (!file) return json(response, request.method === "DELETE" ? 200 : 404, { saved: request.method === "DELETE" });
            const source = join(directory, file.name);
            if (request.method === "DELETE") {
              await rm(source, { force: true });
              return json(response, 200, { saved: true });
            }
            const { size } = await stat(source);
            response.writeHead(200, {
              "Content-Type": "video/mp4", "Content-Length": size, "Cache-Control": "no-store",
            });
            await pipeline(createReadStream(source), response);
            return;
          }
          return json(response, 404, { error: "Playlist file unavailable." });
        } catch (error) {
          if (!response.headersSent && !response.destroyed) json(response, 500, { error: String(error) });
        }
      });
    },
    async closeBundle() {
      closing = true;
      if (active) {
        const job = active;
        if (job.snapshot.status === "running") job.snapshot.status = "cancelled";
        stopWorker(job.child);
        await job.finished;
      }
    },
  };
}
