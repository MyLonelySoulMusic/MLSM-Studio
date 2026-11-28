import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, realpath, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { delimiter, join, sep } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Plugin, ViteDevServer } from "vite";
import type { Job } from "./src/three-d/model";

const prefix = "/__mlsm/three-d";
const root = join(homedir(), "Library", "Application Support", "studio.dynamicsound.animation", "three-d");
const worker = fileURLToPath(new URL("../../tools/three-d/worker.py", import.meta.url));
const MAX_REQUEST = 134 * 1024 * 1024;
const MAX_ASSET = 512 * 1024 * 1024;
const idPattern = /^[a-f0-9]{32}$/;
const actions = new Set(["generate", "install", "update", "repair", "remove", "saveToken", "clearToken",
  "optimize", "resume", "export", "rename", "duplicate", "delete"]);
const extensions = new Map([["glb", "glb"], ["gltf", "gltf"], ["obj", "zip"], ["stl", "stl"], ["ply", "ply"], ["fbx", "fbx"]]);
const phaseLabels: ReadonlyArray<readonly [string, string]> = [
  ["=== Stage 1: Sparse Structure", "Generating 3D structure"],
  ["=== Stage 2", "Generating geometry"], ["=== Stage 3: Decode Shape", "Generating geometry"],
  ["=== Mesh Extraction", "Generating geometry"], ["=== Stage 4: Texture", "Generating textures"],
  ["=== Stage 5: Texture", "Generating textures"], ["Multi-view conditioning:", "Image conditioning"],
  ["Loading pipeline", "Loading AI models"], ["PBR baking", "Baking materials"],
];
const exec = promisify(execFile);

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

interface ExportFile { path: string; name: string }
interface RunningJob {
  view: Job;
  stage: string;
  start: number;
  child: ChildProcessWithoutNullStreams;
  artifact?: ExportFile;
  hasResult: boolean;
  finished: Promise<void>;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid 3D request.");
  return value as Record<string, unknown>;
}

function localRequest(request: IncomingMessage) {
  const host = request.headers.host ?? "";
  const loopback = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
  if (!loopback.has(request.socket.remoteAddress ?? "") || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) return false;
  const site = request.headers["sec-fetch-site"];
  if (site && site !== "same-origin") return false;
  const origin = request.headers.origin;
  const protocol = (request.socket as IncomingMessage["socket"] & { encrypted?: boolean }).encrypted ? "https:" : "http:";
  if (origin && origin !== `${protocol}//${host}`) return false;
  return request.method === "GET" || request.headers["x-mlsm-3d"] === "1";
}

async function body(request: IncomingMessage) {
  const declared = Number(request.headers["content-length"] ?? 0);
  if (declared > MAX_REQUEST) throw new HttpError(413, "The 3D request is too large.");
  if (request.headers["content-type"]?.split(";", 1)[0] !== "application/json") {
    throw new HttpError(415, "JSON required.");
  }
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    const buffer = Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_REQUEST) throw new HttpError(413, "The 3D request is too large.");
    chunks.push(buffer);
  }
  return object(JSON.parse(Buffer.concat(chunks).toString("utf8")));
}

async function python() {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    throw new HttpError(503, "3D Model requires a native Apple Silicon Mac.");
  }
  const directories = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean),
    join(homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
  for (const name of ["python3.12", "python3.11", "python3"]) {
    for (const directory of directories) {
      const candidate = join(directory, name);
      if (!directory.startsWith("/")) continue;
      try { await access(candidate); return candidate; } catch { /* Try the next runtime. */ }
    }
  }
  throw new HttpError(503, "Install Python and uv to use 3D Model.");
}

async function launch(stage: string, payload: Record<string, unknown>, exclusive: boolean) {
  const env = { ...process.env };
  for (const key of ["PYTHONPATH", "PYTHONHOME", "HF_TOKEN", "HUGGING_FACE_HUB_TOKEN"]) delete env[key];
  await mkdir(root, { recursive: true, mode: 0o700 });
  const executable = await python();
  const bootstrap = "import runpy,sys; from pathlib import Path; sys.argv.pop(0); sys.path.insert(0,str(Path(sys.argv[0]).parent)); runpy.run_path(sys.argv[0],run_name='__main__')";
  const args = ["-I", "-B", "-u", "-c", bootstrap, worker, root, stage];
  if (exclusive) args.push("--lock");
  const child = spawn(executable, args, { cwd: root, detached: exclusive, env });
  child.stdin.on("error", () => { /* Worker exit provides the actionable failure. */ });
  child.stdin.end(JSON.stringify(payload) + "\n");
  return child;
}

async function read(action: string) {
  if (action !== "status" && action !== "list") throw new HttpError(400, "Unsupported 3D read operation.");
  const child = await launch(root, { action }, false);
  return new Promise<unknown>((accept, reject) => {
    let result: unknown;
    let message: string | undefined;
    const lines = createInterface({ input: child.stdout });
    child.stderr.resume();
    lines.on("line", line => {
      const event = parseEvent(line);
      if (event?.type === "result") result = event.result;
      if (event?.type === "error" && typeof event.message === "string") message = event.message;
    });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0 && result !== undefined) accept(result);
      else reject(new HttpError(503, message ?? "The local 3D worker is unavailable."));
    });
  });
}

function parseEvent(line: string): Record<string, unknown> | null {
  if (!line.startsWith("{")) return null;
  try { return object(JSON.parse(line)); } catch { return null; }
}

function log(view: Job, message: string) {
  if (!message) return;
  view.log.push(message.slice(0, 440));
  if (view.log.length > 250) view.log.shift();
}

function consume(job: RunningJob, line: string, structured: boolean) {
  const view = job.view;
  const event = structured ? parseEvent(line) : null;
  if (!event) {
    const phase = phaseLabels.find(([prefix]) => line.startsWith(prefix));
    if (phase) view.phase = phase[1];
    log(view, line);
    return;
  }
  const message = typeof event.message === "string" ? event.message : "";
  switch (event.type) {
    case "result":
      job.hasResult = true;
      if (job.artifact) {
        const bytes = (event.result as { bytes: number }).bytes;
        view.result = { bytes, fileName: job.artifact.name };
      } else view.result = event.result as Job["result"];
      return;
    case "metrics":
      view.mlxPeakBytes = typeof event.mlxPeakBytes === "number" ? event.mlxPeakBytes : null;
      return;
    case "phase":
      view.phase = message;
      view.stageFraction = null;
      view.download = null;
      break;
    case "progress":
      view.phase = message;
      view.stageFraction = typeof event.fraction === "number" && event.fraction >= 0 && event.fraction <= 1 ? event.fraction : null;
      return;
    case "download":
      if (typeof event.completed === "number" && typeof event.total === "number") {
        view.phase = message;
        view.download = { message, completed: event.completed, total: event.total };
      }
      break;
    case "error":
      view.error ??= message;
      break;
  }
  log(view, message);
}

function terminate(job: RunningJob, signal: NodeJS.Signals) {
  if (!job.child.pid || job.view.state === "failed" || job.view.state === "completed" || job.view.state === "cancelled") return;
  try { process.kill(-job.child.pid, signal); } catch { /* The worker may have just exited. */ }
}

async function snapshot(job: RunningJob | null) {
  if (!job || (job.view.state !== "running" && job.view.state !== "cancelling")) return job?.view ?? null;
  const view = { ...job.view, elapsed: (Date.now() - job.start) / 1000 };
  if (!job.child.pid) return view;
  const [rss, pressure] = await Promise.allSettled([
    exec("/bin/ps", ["-axo", "pgid=,rss="]),
    exec("/usr/sbin/sysctl", ["-n", "kern.memorystatus_vm_pressure_level"]),
  ]);
  if (rss.status === "fulfilled") {
    const total = rss.value.stdout.split("\n").reduce((sum, line) => {
      const [group, rss] = line.trim().split(/\s+/).map(Number);
      return group === job.child.pid ? sum + (rss ?? 0) : sum;
    }, 0);
    view.rssBytes = total > 0 ? total * 1024 : null;
  }
  if (pressure.status === "fulfilled") {
    const levels: Record<string, string> = { "1": "Normal", "2": "Warning", "4": "Critical" };
    view.memoryPressure = levels[pressure.value.stdout.trim()] ?? null;
  }
  return view;
}

async function streamFile(path: string, response: ServerResponse, headers: Record<string, string> = {}) {
  const details = await stat(path).catch(() => null);
  if (!details?.isFile() || details.size > MAX_ASSET) throw new HttpError(404, "The 3D file is unavailable.");
  response.writeHead(200, { "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store", "Content-Length": details.size, ...headers });
  await pipeline(createReadStream(path), response);
}

async function asset(data: Record<string, unknown>, response: ServerResponse) {
  const { id, asset } = data;
  if (typeof id !== "string" || !idPattern.test(id) || typeof asset !== "string") throw new HttpError(400, "Invalid 3D asset.");
  const base = join(await realpath(root), "projects", id);
  const version = /^version-([a-f0-9]{32})$/.exec(asset);
  let candidate: string;
  if (asset === "original.glb" || asset === "thumbnail.png") candidate = join(base, asset);
  else if (version) candidate = join(base, "versions", `${version[1]}.glb`);
  else if (/^(front|back|left|right)\.(png|jpg|webp)$/.test(asset)) candidate = join(base, "images", asset);
  else throw new HttpError(400, "Invalid 3D asset.");
  const path = await realpath(candidate).catch(() => null);
  if (!path?.startsWith(base + sep)) throw new HttpError(404, "The 3D asset is unavailable.");
  await streamFile(path, response);
}

function fileName(name: unknown, extension: string) {
  const value = typeof name === "string" ? name : "model";
  const clean = Array.from(value, char => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127 || /[<>:"/\\|?*]/.test(char) ? "_" : char;
  }).slice(0, 110).join("").trim();
  return `${(clean || "model").replace(/[\uD800-\uDFFF]/gu, "_")}.${extension}`;
}

async function receive(request: IncomingMessage, stage: string, url: URL) {
  if (request.headers["content-type"] !== "application/octet-stream") throw new HttpError(415, "A binary GLB upload is required.");
  if (Number(request.headers["content-length"] ?? 0) > MAX_ASSET) throw new HttpError(413, "The selected GLB exceeds 512 MB.");
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _, done) {
      size += chunk.length;
      done(size > MAX_ASSET ? new HttpError(413, "The selected GLB exceeds 512 MB.") : null, chunk);
    },
  });
  const path = join(stage, "input.glb");
  // Keep the HTTP stream alive for an error response if the disk write or the size check fails.
  await pipeline(Readable.from(request.iterator({ destroyOnReturn: false })), limit, createWriteStream(path, { flags: "wx", mode: 0o600 }));
  if (size === 0) throw new HttpError(400, "The selected GLB is empty.");
  const name = fileName(url.searchParams.get("name")?.replace(/\.glb$/i, ""), "glb").slice(0, -4);
  return { action: "import", path, name };
}

function attach(server: Pick<ViteDevServer, "middlewares" | "httpServer">) {
  let current: RunningJob | null = null;
  let reserved = false;
  let closing = false;
  let shutdown: Promise<void> | undefined;
  const staging = join(root, "web-staging");

  async function start(request: IncomingMessage, url: URL) {
    if (closing) throw new HttpError(503, "The local 3D service is stopping.");
    if (reserved || current?.view.state === "running" || current?.view.state === "cancelling") {
      throw new HttpError(409, "Wait for the current 3D operation or cancel it.");
    }
    reserved = true;
    const id = randomUUID().replaceAll("-", "");
    const stage = join(staging, id);
    let ownedByWorker = false;
    try {
      await mkdir(stage, { recursive: true, mode: 0o700 });
      const importing = url.pathname === "/import";
      const payload: Record<string, unknown> = importing ? await receive(request, stage, url) : await body(request);
      const action = payload.action;
      if (typeof action !== "string" || (!importing && !actions.has(action))) throw new HttpError(400, "Unsupported 3D operation.");
      let artifact: ExportFile | undefined;
      if (action === "export") {
        const extension = extensions.get(String(payload.format));
        if (!extension) throw new HttpError(400, "Unsupported 3D export format.");
        artifact = { path: join(stage, `model.${extension}`), name: fileName(payload.name, extension) };
        payload.path = artifact.path;
      }
      if (closing) throw new HttpError(503, "The local 3D service is stopping.");
      const child = await launch(stage, payload, true);
      const view: Job = { id, action, phase: "Starting", state: "running", elapsed: 0, log: [], error: null,
        result: null, download: null, stageFraction: null, mlxPeakBytes: null, rssBytes: null, memoryPressure: null };
      const old = current;
      const job: RunningJob = { view, stage, child, start: Date.now(), hasResult: false, finished: Promise.resolve(), ...(artifact && { artifact }) };
      job.finished = new Promise(done => {
        createInterface({ input: child.stdout }).on("line", line => consume(job, line, true));
        createInterface({ input: child.stderr }).on("line", line => consume(job, line, false));
        child.once("error", cause => { view.error = cause.message; });
        child.once("close", async (code, signal) => {
          view.elapsed = (Date.now() - job.start) / 1000;
          if (view.state === "cancelling" && !job.hasResult) {
            view.state = "cancelled";
            view.phase = "Cancelled";
            view.error = null;
          } else if (code === 0 && job.hasResult) {
            view.state = "completed";
            view.phase = "Completed";
          } else {
            view.state = "failed";
            view.phase = "Failed";
            const oom = /out of memory|bad_alloc|memoryerror|metal oom|insufficient memory|cannot allocate memory/i;
            view.error = oom.test(view.error ?? "") || view.log.some(line => oom.test(line))
              ? "Out of memory. Try Preview, close other GPU tasks or reduce the texture size."
              : view.error ?? `3D worker exited unexpectedly (${signal ?? code}).`;
          }
          if (!job.artifact || view.state !== "completed" || closing) await rm(stage, { recursive: true, force: true }).catch(() => {});
          done();
        });
      });
      current = job;
      ownedByWorker = true;
      if (closing) terminate(job, "SIGTERM");
      if (old?.artifact) void rm(old.stage, { recursive: true, force: true }).catch(() => {});
      return id;
    } finally {
      if (!ownedByWorker) await rm(stage, { recursive: true, force: true }).catch(() => {});
      reserved = false;
    }
  }

  function cancel() {
    const job = current;
    if (job?.view.state !== "running") return;
    job.view.state = "cancelling";
    job.view.phase = "Cancelling";
    terminate(job, "SIGTERM");
    const timer = setTimeout(() => terminate(job, "SIGKILL"), 2000);
    timer.unref();
    void job.finished.then(() => clearTimeout(timer));
  }

  server.middlewares.use(prefix, async (request, response) => {
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify(value));
    };
    try {
      if (!localRequest(request)) return send(403, { error: "3D Model is available only from the local MLSM Studio web app." });
      const url = new URL(request.url ?? "/", "http://localhost");
      if (request.method === "GET") {
        if (!current?.artifact || current.view.state !== "completed" || url.pathname !== `/download/${current.view.id}`) {
          return send(404, { error: "This 3D download is unavailable." });
        }
        const name = encodeURIComponent(current.artifact.name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`);
        return await streamFile(current.artifact.path, response, { "Content-Disposition": `attachment; filename*=UTF-8''${name}` });
      }
      if (request.method !== "POST") return send(405, { error: "POST required." });
      switch (url.pathname) {
        case "/read": return send(200, { result: await read(String((await body(request)).action)) });
        case "/start":
        case "/import": return send(202, { result: await start(request, url) });
        case "/job": request.resume(); return send(200, { result: await snapshot(current) });
        case "/cancel": request.resume(); cancel(); return send(200, { result: null });
        case "/asset": return await asset(await body(request), response);
        default: return send(404, { error: "Unknown 3D operation." });
      }
    } catch (error) {
      if (response.headersSent || response.destroyed) return response.destroy();
      const status = error instanceof HttpError ? error.status : error instanceof SyntaxError ? 400 : 500;
      return send(status, { error: error instanceof Error ? error.message : "Local 3D operation failed." });
    }
  });

  function close() {
    if (shutdown) return shutdown;
    closing = true;
    cancel();
    const job = current;
    shutdown = (job?.finished ?? Promise.resolve()).then(() => job && rm(job.stage, { recursive: true, force: true }).catch(() => {})).then(() => {});
    return shutdown;
  }
  server.httpServer?.once("close", () => { void close(); });
  return close;
}

export function localThreeDService(): Plugin {
  let close: (() => Promise<void>) | undefined;
  return {
    name: "mlsm-three-d",
    configureServer(server) { close = attach(server); },
    configurePreviewServer(server) { close = attach(server); },
    async closeBundle() { await close?.(); },
  };
}
