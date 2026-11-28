import { useCallback, useEffect, useRef, useState } from "react";
import { beginTask } from "../services/task-history";
import { active, downloadExport, importGlb, localThreeD, native, readHost, readJob, readLibrary, startJob, type Host, type Job, type ModelProject } from "./model";

const taskHistory = new Map<string, ReturnType<typeof beginTask>>();

export function useThreeDModel() {
  const [host, setHost] = useState<Host | null>(null);
  const [library, setLibrary] = useState<ModelProject[]>([]);
  const [project, setProject] = useState<ModelProject | null>(null);
  const [version, setVersion] = useState("original");
  const [job, setJob] = useState<Job | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const latest = useRef<{ id: string; download: boolean } | null>(null);
  const handled = useRef<string | null>(null);
  const launchLock = useRef(false);

  const refresh = useCallback(async () => {
    if (!localThreeD()) return;
    const results = await Promise.allSettled([readHost(), readLibrary()]);
    if (results[0].status === "fulfilled") setHost(results[0].value);
    else setError(String(results[0].reason));
    if (results[1].status === "fulfilled") setLibrary(results[1].value);
    else setError(String(results[1].reason));
  }, []);

  const open = useCallback((model: ModelProject | null, variant = "original") => {
    setProject(model);
    setVersion(variant);
  }, []);

  useEffect(() => {
    if (!localThreeD()) return;
    let disposed = false;
    let timeout: number | undefined;
    const poll = async () => {
      let running = false;
      try {
        const requested = latest.current;
        const current = await readJob();
        if (disposed || launchLock.current || requested !== latest.current) return;
        running = active(current);
        if (requested && current?.id !== requested.id) {
          latest.current = null;
          setStarting(false);
          taskHistory.get(requested.id)?.("interrupted");
          taskHistory.delete(requested.id);
          setError("The local 3D operation is no longer active.");
          void refresh();
        }
        setJob(current);
        if (!current || current.state === "running" || current.state === "cancelling" || handled.current === current.id) return;
        handled.current = current.id;
        latest.current = null;
        setStarting(false);
        taskHistory.get(current.id)?.(current.state, current.error ?? undefined);
        taskHistory.delete(current.id);
        if (current.state === "completed") {
          const data = current.result;
          if (data && "project" in data) open(data.project, data.version);
          if (data && "schemaVersion" in data) open(data);
          if (current.action === "delete") setProject(null);
          if (requested?.id === current.id && requested.download && data && "fileName" in data) {
            downloadExport(current.id, data.fileName);
          }
        }
        void refresh();
      } catch (cause) {
        if (!disposed) setError(String(cause));
      } finally {
        if (!disposed) timeout = window.setTimeout(() => { void poll(); }, running ? 950 : 500);
      }
    };
    void refresh();
    void poll();
    return () => { disposed = true; window.clearTimeout(timeout); };
  }, [open, refresh]);

  const run = useCallback(async (request: Record<string, unknown> | File) => {
    if (launchLock.current || latest.current) return;
    launchLock.current = true;
    setError("");
    setStarting(true);
    try {
      const id = request instanceof File ? await importGlb(request) : await startJob(request);
      latest.current = { id, download: !native() && !(request instanceof File) && request.action === "export" };
      if (!(request instanceof File) && (request.action === "generate" || request.action === "optimize" || request.action === "resume")) {
        taskHistory.set(id, beginTask(`3D Model · ${request.action === "generate" ? "Generate" : "Optimize"}`));
      }
    } catch (cause) {
      setError(String(cause));
      setStarting(false);
    } finally {
      launchLock.current = false;
    }
  }, []);

  return { host, library, project, version, job, busy: starting || active(job), error, setError, run, open, refresh };
}
