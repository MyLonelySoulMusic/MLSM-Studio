import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cancelJob, formatBytes, imageMime, readAsset, viewLabels, type EngineId, type GenerationSettings, type Host,
  type Job, type ModelProject, type ModelStats, type View, type Surface } from "./model";

export type Translate = (italian: string, english: string) => string;

export function AssetImage({ project, asset, alt }: { project: string; asset: string; alt: string }) {
  const [source, setSource] = useState("");
  useEffect(() => {
    let cancelled = false;
    let url = "";
    setSource("");
    void readAsset(project, asset).then(data => {
      if (cancelled) return;
      url = URL.createObjectURL(new Blob([data], { type: imageMime(asset) }));
      setSource(url);
    }).catch(() => {});
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [project, asset]);
  return source ? <img src={source} alt={alt} /> : <span className="three-d-empty-thumbnail" aria-hidden="true">◇</span>;
}

export function ReferenceSlot({ view, file, disabled, onFile, t }: {
  view: View; file?: File | undefined; disabled: boolean; onFile: (file?: File) => void; t: Translate;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [src, setSrc] = useState("");
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!file) { setSrc(""); return; }
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="three-d-slot">
    <span id={id}>{viewLabels[view]} {view === "front" && <span className="three-d-required" aria-label={t("obbligatoria", "required")}>*</span>}</span>
    <input hidden ref={input} type="file" accept=".png,.jpg,.jpeg,.webp" onChange={event => {
      const selected = event.currentTarget.files?.[0];
      if (selected) onFile(selected);
      event.currentTarget.value = "";
    }} />
    <button type="button" className="three-d-slot-target" aria-describedby={id} data-over={over} disabled={disabled}
      title={file?.name ?? t("Seleziona da Finder", "Choose from Finder")}
      onClick={() => input.current?.click()}
      onDragOver={event => { event.preventDefault(); if (!disabled) setOver(true); }}
      onDragLeave={() => setOver(false)} onDrop={event => {
        event.preventDefault(); event.stopPropagation(); setOver(false);
        if (!disabled && event.dataTransfer.files[0]) onFile(event.dataTransfer.files[0]);
      }}>
      {src ? <img src={src} alt={file?.name ?? viewLabels[view]} /> : <span><b>+</b>{t("Aggiungi", "Add image")}</span>}
    </button>
    {file && <div className="three-d-slot-caption"><span title={file.name}>{file.name}</span>
      <button type="button" disabled={disabled} onClick={() => onFile()} aria-label={`${t("Rimuovi", "Remove")} ${viewLabels[view]}`}>×</button>
    </div>}
  </div>;
}

export function Check({ checked, onChange, children, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; children: ReactNode; disabled?: boolean;
}) {
  return <label className="three-d-check"><input type="checkbox" checked={checked} disabled={disabled}
    onChange={event => onChange(event.currentTarget.checked)} />{children}</label>;
}

export function Numeric({ label, value, min, max, step, onChange, disabled }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void; disabled?: boolean;
}) {
  return <label>{label}<input type="number" min={min} max={max} step={step ?? 1}
    disabled={disabled} value={Number.isFinite(value) ? value : ""}
    onChange={event => onChange(event.currentTarget.valueAsNumber)} /></label>;
}

export function AdvancedSettings({ settings, engine, resolution, textures, update, t }: {
  settings: GenerationSettings; engine: EngineId; resolution: number[]; textures: number[];
  update: (patch: Partial<GenerationSettings>) => void; t: Translate;
}) {
  return <details className="three-d-details"><summary>Advanced Settings</summary>
    <div className="three-d-fields">
      {engine !== "tripo" && <><Numeric label="Seed" value={settings.seed} min={0} max={4_294_967_295} disabled={settings.randomSeed} onChange={seed => update({ seed })} />
      <Check checked={settings.randomSeed} onChange={randomSeed => update({ randomSeed })}>{t("Seed casuale", "Random seed")}</Check></>}
      <label>{t("Risoluzione geometrica", "Generation resolution")}
        <select value={settings.resolution} onChange={event => update({ resolution: Number(event.target.value) })}>
          {resolution.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
      {engine !== "tripo" && <Numeric label="Sampling steps" value={settings.steps} min={1} max={32} onChange={steps => update({ steps })} />}
      <Numeric label={t("Target triangoli", "Triangle target")} value={settings.triangles} min={1000} max={2_000_000}
        disabled={!settings.simplify} onChange={triangles => update({ triangles })} />
      <label>{t("Risoluzione texture", "Texture resolution")}
        <select value={settings.textureSize} disabled={!settings.texture} onChange={event => update({ textureSize: Number(event.target.value) })}>
          {textures.map(value => <option key={value} value={value}>{value} px</option>)}
        </select>
      </label>
      <Check checked={settings.simplify} onChange={simplify => update({ simplify })}>{t("Semplifica mesh", "Mesh simplification")}</Check>
      {engine === "single" && <>
        <Check checked={settings.repair} onChange={repair => update({ repair })}>{t("Ripara geometria", "Geometry repair")}</Check>
        <Check checked={settings.holeFill} disabled={!settings.repair} onChange={holeFill => update({ holeFill })}>{t("Riempi fori", "Hole filling")}</Check>
        <Check checked={settings.normals} onChange={normals => update({ normals })}>{t("Correggi normali esterne", "Correct exterior normals")}</Check>
      </>}
      <Check checked={settings.texture} onChange={texture => update({ texture, pbr: texture && settings.pbr })}>{engine === "tripo" ? t("Cuoci texture dai colori dei vertici", "Bake vertex colors to texture") : t("Genera texture", "Generate textures")}</Check>
      {engine !== "tripo" && <Check checked={settings.pbr} disabled={!settings.texture} onChange={pbr => update({ pbr })}>PBR</Check>}
      {engine === "single" && <>
        <label>{t("Quantizzazione (sperimentale)", "Quantization (experimental)")}
          <select value={settings.quantization} onChange={event => update({ quantization: Number(event.target.value) as 0 | 4 | 8 })}>
            <option value={0}>{t("Disattivata", "Off")}</option><option value={4}>INT4</option><option value={8}>INT8</option>
          </select>
        </label>
        <Check checked={settings.checkpoint} onChange={checkpoint => update({ checkpoint })}>{t("Salva checkpoint", "Save checkpoints")}</Check>
      </>}
    </div>
  </details>;
}

export function ModelMetrics({ stats, t }: { stats: ModelStats; t: Translate }) {
  const numbers = new Intl.NumberFormat();
  return <dl className="three-d-metrics">
    <div><dt>{t("Vertici", "Vertices")}</dt><dd>{numbers.format(stats.vertices)}</dd></div>
    <div><dt>{t("Triangoli", "Triangles")}</dt><dd>{numbers.format(stats.triangles)}</dd></div>
    <div><dt>{t("Materiali", "Materials")}</dt><dd>{stats.materials}</dd></div>
    <div><dt>Texture</dt><dd>{stats.textures.map(([w, h]) => `${w}×${h}`).join(", ") || "—"}</dd></div>
    <div><dt>GLB</dt><dd>{formatBytes(stats.bytes)}</dd></div>
    <div><dt>Bounding box</dt><dd>{stats.bounds.map(size => Number(size.toPrecision(4))).join(" × ")}</dd></div>
  </dl>;
}

export function Progress({ job, t, onError }: { job: Job; t: Translate; onError: (message: string) => void }) {
  const running = job.state === "running" || job.state === "cancelling";
  const elapsed = Math.floor(job.elapsed);
  return <section className="three-d-panel three-d-progress" aria-label={t("Attività 3D", "3D activity")}>
    <div className="three-d-progress-heading"><strong role="status">{job.phase}</strong>
      <span>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}</span>
      {running && <button type="button" disabled={job.state === "cancelling"} onClick={() => { void cancelJob().catch(cause => onError(String(cause))); }}>Cancel</button>}
    </div>
    {running && (job.download?.total
      ? <progress max={Math.max(job.download.total, job.download.completed)} value={job.download.completed} aria-label={t("Download verificato", "Verified download")} />
      : <progress max={1} value={job.stageFraction ?? undefined} aria-label={t("Avanzamento fase", "Stage progress")} />)}
    <div className="three-d-progress-meta">
      {job.download && <span>{formatBytes(job.download.completed)} / {formatBytes(job.download.total)}</span>}
      {running && <span>RSS {job.rssBytes ? formatBytes(job.rssBytes) : "—"}</span>}
      {running && <span>{t("Pressione memoria", "Memory pressure")} · {job.memoryPressure ?? "—"}</span>}
      {job.mlxPeakBytes !== null && <span>MLX peak · {formatBytes(job.mlxPeakBytes)}</span>}
    </div>
    {job.error && <p role="alert" className="three-d-error">{job.error}</p>}
    {job.log.length > 0 && <details className="three-d-details"><summary>Log</summary><pre tabIndex={0}>{job.log.slice(-100).join("\n")}</pre></details>}
  </section>;
}

export function EngineManager({ host, tokenValue, setToken, busy, run, refresh, t }: {
  host: Host | null; tokenValue: string; setToken: (value: string) => void; busy: boolean;
  run: (request: Record<string, unknown>) => Promise<void>; refresh: () => Promise<void>; t: Translate;
}) {
  const [remove, setRemove] = useState<EngineId | null>(null);
  return <section className="three-d-manage">
    <header className="three-d-section-heading"><div><h2>Engines</h2>
      <p>{t("I pesi vengono scaricati durante l’installazione. La generazione usa la cache locale.", "Weights download during installation. Generation uses the local cache.")}</p></div>
      <button type="button" disabled={busy} onClick={() => { void refresh(); }}>{t("Verifica stato", "Check status")}</button>
    </header>
    {host && <div className="three-d-host">
      <span>macOS {host.macOS}</span><span>{host.memoryBytes ? formatBytes(host.memoryBytes) : "—"} {t("memoria unificata", "unified memory")}</span>
      <span>{formatBytes(host.diskFree)} {t("liberi", "free")}</span><span>uv {host.uv ? "✓" : "—"} · Git {host.git ? "✓" : "—"} · Blender CLI {host.blender ? "✓" : "—"}</span>
    </div>}
    <div className="three-d-engine-grid">
      {host?.engines.map(engine => <article className="three-d-panel" key={engine.id}>
        <div className="three-d-section-heading"><h3>{engine.id === "single" ? "TRELLIS.2 MLX" : engine.id === "tripo" ? "TripoSR MLX" : "TRELLIS.2 Multi-View · MPS (azimuth)"}</h3>
          <span className="three-d-status" data-ready={engine.ready}>{!engine.supported ? t("Incompatibile", "Incompatible")
            : engine.ready ? t("Pronto offline", "Offline ready")
              : engine.runtimeInstalled ? t("Pesi mancanti", "Weights missing") : t("Da installare", "Not installed")}</span></div>
        <p>{engine.reason ?? (engine.id === "single" ? t("Compatibile con questo Mac. Supporta Single Image e Multi-Image sperimentale su Metal.", "Compatible with this Mac. Supports Single Image and experimental Multi-Image on Metal.")
          : engine.id === "tripo" ? t("Pesi pubblici, nessun account o token. Inferenza MLX e finitura mesh su CPU.", "Public weights with no account or token. MLX inference and CPU mesh finishing.")
          : t("Campionamento sperimentale da 2–4 viste con un unico latente.", "Experimental shared-latent sampling from 2–4 views."))}</p>
        {engine.id === "single" && engine.supported && !engine.ready && <p>{t(
          "Per scaricare DINOv3 serve un token di lettura Hugging Face con accesso approvato ai pesi.",
          "DINOv3 requires a Hugging Face read token with approved access to the weights.",
        )}</p>}
        <dl className="three-d-engine-info">
          <div><dt>{t("Pesi previsti", "Model download")}</dt><dd>{formatBytes(engine.modelBytes)}</dd></div>
          <div><dt>{t("Versione", "Version")}</dt><dd title={engine.revision ?? undefined}>{engine.version ?? "—"}{engine.revision ? ` · ${engine.revision.slice(0, 8)}` : ""}</dd></div>
          <div><dt>{t("Integrità", "Integrity")}</dt><dd>{engine.integrity === "verified" ? t("Hash verificati", "Hashes verified") : t("Incompleta", "Incomplete")}</dd></div>
        </dl>
        {!engine.ready && engine.supported && host.diskFree < engine.modelBytes && <p className="three-d-notice">{t("Lo spazio libero è inferiore al totale dei pesi.", "Free disk space is below the model download size.")}</p>}
        <div className="three-d-actions">
          <button type="button" className="three-d-primary" disabled={busy || !engine.supported || !host.uv || !host.git || engine.ready}
            onClick={() => { void run({ action: "install", engine: engine.id }); }}>Install</button>
          <button type="button" disabled={busy || !engine.supported || !engine.runtimeInstalled}
            onClick={() => { void run({ action: "update", engine: engine.id }); }}>Update</button>
          <button type="button" disabled={busy || !engine.supported}
            onClick={() => { void run({ action: "repair", engine: engine.id }); }}>Repair</button>
          <button type="button" disabled={busy} onClick={() => setRemove(engine.id)}>Remove</button>
        </div>
        {remove === engine.id && <div className="three-d-confirm">
          <p>{t("Rimuovere l’ambiente e i pesi di questo motore?", "Remove this engine's environment and model files?")}</p>
          <button type="button" disabled={busy} onClick={() => { setRemove(null); void run({ action: "remove", engine: engine.id }); }}>Remove</button>
          <button type="button" onClick={() => setRemove(null)}>Cancel</button>
        </div>}
      </article>)}
    </div>
    <article className="three-d-panel three-d-keychain">
      <h3>Hugging Face · Keychain</h3>
      <p>{t("Richiedi accesso a DINOv3 e salva un token di lettura in Portachiavi.", "Request DINOv3 access and save a read token in Keychain.")}</p>
      <div className="three-d-links">
        <a href="https://huggingface.co/stabilityai/TripoSR/resolve/main/model.ckpt" target="_blank" rel="noreferrer">TripoSR · {t("download diretto", "direct download")}</a>
        <a href="https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m" target="_blank" rel="noreferrer">DINOv3</a>
        <a href="https://huggingface.co/briaai/RMBG-2.0" target="_blank" rel="noreferrer">RMBG-2.0 · Multi-View</a>
        <a href="https://huggingface.co/settings/tokens" target="_blank" rel="noreferrer">{t("Crea token", "Create token")}</a>
        {!host?.uv && <a href="https://docs.astral.sh/uv/getting-started/installation/" target="_blank" rel="noreferrer">Install uv</a>}
      </div>
      <form className="three-d-actions" onSubmit={event => {
        event.preventDefault();
        const value = tokenValue.trim();
        if (!value) return;
        setToken("");
        void run({ action: "saveToken", token: value });
      }}>
        <input type="password" aria-label="Hugging Face token" placeholder="hf_…" autoComplete="off" spellCheck={false}
          value={tokenValue} onChange={event => setToken(event.target.value)} />
        <button type="submit" disabled={busy || !host || !tokenValue.trim()}>{t("Salva in Portachiavi", "Save in Keychain")}</button>
        <button type="button" disabled={busy || !host} onClick={() => { void run({ action: "clearToken" }); }}>{t("Rimuovi token", "Clear token")}</button>
      </form>
    </article>
  </section>;
}

interface MeshOptions {
  triangles: number; textureSize: number; scale: number; blender: boolean; weld: boolean; deduplicate: boolean;
  artifacts: boolean; normals: boolean; smooth: boolean; repair: boolean; fill: boolean; center: boolean; ground: boolean;
}
const operations: Array<[keyof Omit<MeshOptions, "triangles" | "textureSize" | "scale" | "blender">, string, string]> = [
  ["deduplicate", "Rimuovi vertici duplicati", "Remove duplicate vertices"],
  ["weld", "Unisci vertici", "Merge vertices"], ["artifacts", "Rimuovi frammenti", "Remove disconnected artifacts"],
  ["normals", "Ricalcola normali", "Recalculate normals"], ["smooth", "Leviga superficie", "Smooth surface"],
  ["repair", "Ripara mesh", "Repair mesh"], ["fill", "Riempi piccoli fori", "Fill small holes"],
  ["center", "Centra pivot", "Center pivot"], ["ground", "Allinea a terra", "Ground alignment"],
];

export function MeshOptimization({ project, version, busy, hasBlender, surface, run, t }: {
  project: ModelProject; version: string; busy: boolean; hasBlender: boolean; surface?: Surface | undefined;
  run: (request: Record<string, unknown>) => Promise<void>; t: Translate;
}) {
  const [name, setName] = useState("Optimized");
  const [target, setTarget] = useState("100000");
  const [custom, setCustom] = useState(100_000);
  const [options, setOptions] = useState<MeshOptions>({ triangles: 100_000, textureSize: 1024, scale: 1, blender: false,
    weld: false, deduplicate: false, artifacts: false, normals: true, smooth: false, repair: false, fill: false, center: false, ground: false });
  const triangles = target === "custom" ? custom : Number(target);
  const invalid = !Number.isInteger(triangles) || triangles < 0 || triangles > 2_000_000
    || !Number.isFinite(options.scale) || options.scale < 0.001 || options.scale > 1000 || !name.trim();
  const submit = (action: "optimize" | "resume") => {
    const payload = { ...options, surface, triangles };
    void run({ action, id: project.id, version, name, options: payload });
  };
  return <details className="three-d-panel three-d-optimization"><summary>Mesh Optimization</summary>
    <fieldset disabled={busy}>
      <label>{t("Nome versione", "Version name")}<input value={name} maxLength={120} onChange={event => setName(event.target.value)} /></label>
      <button type="button" onClick={() => { setName("Web / Three.js"); setTarget("10000"); setOptions(old => ({ ...old, textureSize: 512 })); }}>Web / Three.js</button>
      <label>{t("Decimazione · target triangoli", "Decimation · triangle target")}
        <select value={target} onChange={event => setTarget(event.target.value)}>
          <option value="0">{t("Disattivata", "Off")}</option>
          {[5000, 10000, 20000, 50000, 100000].map(value => <option key={value} value={value}>{new Intl.NumberFormat().format(value)}</option>)}
          <option value="custom">Custom</option>
        </select>
      </label>
      {target === "custom" && <Numeric label={t("Triangoli", "Triangles")} value={custom} min={4} max={2_000_000} onChange={setCustom} />}
      <label>{t("Limite texture", "Texture limit")}
        <select value={options.textureSize} onChange={event => setOptions(old => ({ ...old, textureSize: Number(event.target.value) }))}>
          <option value={0}>{t("Originale", "Original")}</option>
          {[512, 1024, 2048, 4096].map(value => <option key={value} value={value}>{value} px</option>)}
        </select>
      </label>
      <Numeric label={t("Scala uniforme", "Uniform scale")} value={options.scale} min={0.001} max={1000} step={0.001}
        onChange={scale => setOptions(old => ({ ...old, scale }))} />
      {operations.map(([key, it, en]) => <Check key={key} checked={options[key]} onChange={value => setOptions(old => ({ ...old, [key]: value }))}>{t(it, en)}</Check>)}
      <Check checked={options.blender} disabled={!hasBlender} onChange={blender => setOptions(old => ({ ...old, blender }))}>Blender CLI</Check>
      <div className="three-d-actions">
        <button type="button" className="three-d-primary" disabled={invalid} onClick={() => submit("optimize")}>{t("Crea versione", "Create version")}</button>
        {project.checkpoint && <button type="button" disabled={invalid || triangles < 1000 || !options.textureSize}
          title={t("Ricalcola UV e texture con target triangoli e risoluzione selezionati.", "Rebake UVs and textures with the selected triangle target and texture size.")}
          onClick={() => submit("resume")}>{t("Esporta da checkpoint", "Rebake from checkpoint")}</button>}
      </div>
    </fieldset>
  </details>;
}
