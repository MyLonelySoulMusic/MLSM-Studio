import { useEffect, useMemo, useRef, useState } from "react";
import { open as openFile, save } from "@tauri-apps/plugin-dialog";
import { useUiPreferences } from "../services/ui-preferences";
import { AdvancedSettings, AssetImage, Check, EngineManager, MeshOptimization, ModelMetrics, Progress, ReferenceSlot } from "./ThreeDControls";
import { ThreeDPreviewRenderer } from "./ThreeDPreviewRenderer";
import { active, downloadUrl, formatBytes, localThreeD, native, pictureBase64, presetSettings, presets, readAsset, surfaces, views, viewLabels,
  type CameraView, type Display, type Format, type GenerationMode, type GenerationSettings, type ModelProject,
  type Preset, type SurfaceName, type View } from "./model";
import { useThreeDModel } from "./useThreeDModel";
import "./three-d.css";

const displays: Display[] = ["PBR", "Textured", "Solid", "Wireframe", "Clay", "Normals"];
const angles: CameraView[] = ["reset", ...views, "top", "bottom"];
const formats: Array<[Format, string]> = [
  ["glb", "GLB"], ["gltf", "glTF"], ["obj", "OBJ + MTL + textures (ZIP)"],
  ["stl", "STL"], ["ply", "PLY"], ["fbx", "FBX · Blender CLI"],
];
const MAX_REFERENCE = 24 * 1024 * 1024;

export default function ThreeDModelView({ onHome }: { onHome: () => void }) {
  const { language } = useUiPreferences();
  const t = (it: string, en: string) => language === "it" ? it : en;
  const model = useThreeDModel();
  const { host, project, version, library, job, busy, error, setError, run, open, refresh } = model;
  const [page, setPage] = useState<"generate" | "library" | "engines">("generate");
  const [images, setImages] = useState<Partial<Record<View, File>>>({});
  const [mode, setMode] = useState<GenerationMode>("tripo");
  const mlxMulti = mode === "mlx-multi";
  const engine = mlxMulti ? "single" : mode;
  const multiple = mlxMulti || engine === "multi";
  const [preset, setPreset] = useState<Preset>("Preview");
  const [settings, setSettings] = useState(() => presetSettings("Preview", "tripo"));
  const [name, setName] = useState("");
  const [tokenValue, setToken] = useState("");
  const [encoding, setEncoding] = useState(false);
  const [format, setFormat] = useState<Format>("glb");
  const [startingExport, setStartingExport] = useState(false);
  const [data, setData] = useState<ArrayBuffer | null>(null);
  const [loading, setLoading] = useState(false);
  const [display, setDisplay] = useState<Display>("PBR");
  const [camera, setCamera] = useState<{ view: CameraView; revision: number }>({ view: "reset", revision: 0 });
  const [comparison, setComparison] = useState<View | null>(null);
  const [surfaceName, setSurface] = useState<SurfaceName>("Original");
  const [custom, setCustom] = useState("#ba81a2");
  const [grid, setGrid] = useState(true);
  const [rotate, setRotate] = useState(false);
  const [background, setBackground] = useState("#24212a");
  const [light, setLight] = useState(75);
  const [fullscreen, setFullscreen] = useState(false);
  const [manage, setManage] = useState<{ action: "rename" | "duplicate" | "delete"; project: ModelProject; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const glbInput = useRef<HTMLInputElement>(null);
  const currentEngine = host?.engines.find(candidate => candidate.id === engine);
  const lowMemory = Boolean(host?.memoryBytes && host.memoryBytes <= 16 * 1024 ** 3);
  const resolutions = (mlxMulti ? [512] : currentEngine?.resolutions ?? (engine === "tripo" ? [128, 160, 192, 256] : [512, 768, 1024])).filter(value => !lowMemory || value < 1024);
  const textures = (mlxMulti ? [512, 1024] : currentEngine?.textures ?? (engine === "tripo" ? [512, 1024, 2048] : [512, 1024, 2048, 4096])).filter(value => !lowMemory || value <= 2048);
  const working = busy || encoding;
  const exportJob = job?.action === "export" ? job : null;
  const exporting = startingExport || active(exportJob);
  const exportResult = exportJob?.state === "completed" && exportJob.result && "bytes" in exportJob.result ? exportJob.result : null;
  const surface = useMemo(() => surfaceName === "Custom Color" ? { ...surfaces[surfaceName], color: custom } : surfaces[surfaceName], [surfaceName, custom]);
  const projectId = project?.id;
  const current = project?.versions.find(item => item.id === version) ?? project;
  const ref = comparison ? project?.references[comparison] : undefined;

  useEffect(() => {
    let disposed = false;
    setData(null);
    if (!projectId) { setLoading(false); return; }
    setLoading(true);
    void readAsset(projectId, version === "original" ? "original.glb" : `version-${version}`).then(content => {
      if (!disposed) setData(content);
    }).catch(cause => { if (!disposed) setError(String(cause)); }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [projectId, version, setError]);

  useEffect(() => {
    if (!fullscreen) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setFullscreen(false); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [fullscreen]);

  function angle(view: CameraView) {
    setCamera(old => ({ view, revision: old.revision + 1 }));
  }

  function selectEngine(value: GenerationMode) {
    setMode(value);
    setPreset("Preview");
    setSettings(old => presetSettings("Preview", value, old));
  }

  function selectPreset(value: Preset) {
    setPreset(value);
    setSettings(old => presetSettings(value, mode, old));
  }

  function selectImage(view: View, file?: File) {
    if (file && (!/\.(png|jpe?g|webp)$/i.test(file.name) || file.size > MAX_REFERENCE || !file.size)) {
      setError(t("Scegli un PNG, JPG o WebP fino a 24 MB.", "Choose a PNG, JPG or WebP image up to 24 MB."));
      return;
    }
    setError("");
    setImages(old => ({ ...old, [view]: file }));
  }

  const referenceCount = views.filter(view => Boolean(images[view])).length;
  const valid = resolutions.includes(settings.resolution) && textures.includes(settings.textureSize)
    && (engine === "tripo" || Number.isInteger(settings.steps) && settings.steps >= 1 && settings.steps <= 32)
    && (!settings.simplify || Number.isInteger(settings.triangles) && settings.triangles >= 1000 && settings.triangles <= 2_000_000)
    && (engine === "tripo" || settings.randomSeed || Number.isInteger(settings.seed) && settings.seed >= 0 && settings.seed <= 4_294_967_295);
  const canGenerate = Boolean(!working && currentEngine?.ready && currentEngine.supported && images.front
    && (!multiple || referenceCount > 1) && valid);
  const meshAvailable = host?.engines.some(candidate => candidate.runtimeInstalled) ?? false;

  async function generate() {
    if (!canGenerate || !images.front) return;
    setEncoding(true);
    setError("");
    try {
      const encoded: Partial<Record<View, string>> = {};
      for (const view of views) {
        const file = images[view];
        if (file) encoded[view] = await pictureBase64(file);
      }
      setComparison(null);
      angle("reset");
      await run({ action: "generate", engine, settings: {
        ...settings, seed: settings.randomSeed ? 0 : settings.seed, triangles: settings.simplify ? settings.triangles : 1000,
      }, images: encoded, name: name.trim() || images.front.name.replace(/\.[^.]+$/, "").slice(0, 120) });
    } catch (cause) { setError(String(cause)); }
    finally { setEncoding(false); }
  }

  function startImport(input: Record<string, unknown> | File) {
    setPage("generate");
    setSurface("Original");
    setComparison(null);
    angle("reset");
    void run(input);
  }

  async function importModel() {
    if (!native()) {
      glbInput.current?.click();
      return;
    }
    try {
      const path = await openFile({ multiple: false, directory: false, filters: [{ name: "GLB", extensions: ["glb"] }] });
      if (typeof path === "string") startImport({ action: "import", path });
    } catch (cause) { setError(String(cause)); }
  }

  async function exportModel() {
    if (!project || working || startingExport) return;
    setStartingExport(true);
    const extension = format === "obj" ? "zip" : format;
    const title = (current?.name ?? project.name).replace(/[<>:"/\\|?*]/g, "_");
    try {
      if (!native()) {
        await run({ action: "export", id: project.id, version, format, name: title, surface });
        return;
      }
      const path = await save({ defaultPath: `${title}.${extension}`, filters: [{ name: format.toUpperCase(), extensions: [extension] }] });
      if (path) await run({ action: "export", id: project.id, version, format, path, surface });
    } catch (cause) { setError(String(cause)); }
    finally { setStartingExport(false); }
  }

  function openModel(item: ModelProject) {
    setSurface("Original");
    setComparison(null);
    setDisplay("PBR");
    angle("reset");
    open(item);
    setPage("generate");
  }

  return <main className="three-d-studio">
    <header className="three-d-header">
      <div className="three-d-title">
        <button type="button" onClick={onHome}>← {t("Aree", "Areas")}</button>
        <span className="three-d-icon" aria-hidden="true"><svg viewBox="0 0 32 32"><path d="m16 3 12 7v12l-12 7-12-7V10l12-7Zm0 13 12-6M16 16 4 10m12 6v13" /></svg></span>
        <h1>3D Model</h1>
      </div>
      <nav className="three-d-navigation" aria-label="3D Model">
        <button type="button" aria-current={page === "generate" ? "page" : undefined} onClick={() => setPage("generate")}>{t("Genera", "Generate")}</button>
        <button type="button" aria-current={page === "library" ? "page" : undefined} onClick={() => setPage("library")}>My 3D Models</button>
        <button type="button" aria-current={page === "engines" ? "page" : undefined} onClick={() => setPage("engines")}>Engines</button>
      </nav>
    </header>
    <div className="three-d-body">
      {!localThreeD() && <p className="three-d-notice" role="status">{t("Avvia MLSM Studio con npm run dev e apri localhost per accedere ai motori 3D.", "Start MLSM Studio with npm run dev and open localhost to access local 3D engines.")}</p>}
      {!native() && <input ref={glbInput} type="file" accept=".glb,model/gltf-binary" hidden onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (!file) return;
        if (!/\.glb$/i.test(file.name) || file.size > 512 * 1024 * 1024 || file.size === 0) {
          setError(t("Scegli un GLB valido fino a 512 MB.", "Choose a valid GLB up to 512 MB."));
          return;
        }
        startImport(file);
      }} />}
      {error && <p className="three-d-error" role="alert">{error} <button type="button" onClick={() => setError("")} aria-label={t("Chiudi errore", "Dismiss error")}>×</button></p>}
      {page === "engines" && <EngineManager host={host} tokenValue={tokenValue} setToken={setToken} run={run} busy={working} refresh={refresh} t={t} />}
      {page === "library" && <section className="three-d-manage">
        <header className="three-d-section-heading"><h2>My 3D Models</h2><div className="three-d-actions">
          <input type="search" aria-label={t("Cerca modelli", "Search models")} placeholder={t("Cerca modelli", "Search models")} value={search} onChange={event => setSearch(event.target.value)} />
          <button type="button" disabled={working || !meshAvailable} onClick={() => { void importModel(); }}>{t("Importa GLB", "Import GLB")}</button>
        </div></header>
        {library.length === 0 && <p className="three-d-notice">{t("I modelli generati o importati appariranno qui.", "Generated and imported models appear here.")}</p>}
        {library.length > 0 && <div className="three-d-library">
          {library.filter(item => item.name.toLocaleLowerCase().includes(search.toLocaleLowerCase())).map(item => <article className="three-d-panel" key={item.id}>
            <button type="button" className="three-d-model-card" onClick={() => openModel(item)}>
              <span className="three-d-model-thumbnail">{item.thumbnail ? <AssetImage project={item.id} asset="thumbnail.png" alt="" /> : <span aria-hidden="true">◇</span>}</span>
              <strong>{item.name}</strong><small>{new Date(item.createdAt).toLocaleDateString()} · {formatBytes(item.stats.bytes)}</small>
            </button>
            <div className="three-d-actions">
              <button type="button" disabled={working} onClick={() => setManage({ action: "rename", project: item, name: item.name })}>{t("Rinomina", "Rename")}</button>
              <button type="button" disabled={working} onClick={() => setManage({ action: "duplicate", project: item, name: `${item.name.slice(0, 110)} · Copy` })}>{t("Duplica", "Duplicate")}</button>
              <button type="button" disabled={working} onClick={() => setManage({ action: "delete", project: item, name: item.name })}>{t("Elimina", "Delete")}</button>
            </div>
            {manage?.project.id === item.id && <form className="three-d-confirm" onSubmit={event => {
              event.preventDefault();
              if (!manage.name.trim()) return;
              void run({ action: manage.action, id: item.id, name: manage.name });
              setManage(null);
            }}>
              {manage.action === "delete" ? <p>{t("Eliminare il progetto e le sue versioni?", "Delete this project and its versions?")}</p> :
                <label>{t("Nome", "Name")}<input value={manage.name} maxLength={120} onChange={event => setManage({ ...manage, name: event.target.value })} /></label>}
              <div className="three-d-actions"><button type="submit" disabled={working}>{t("Conferma", "Confirm")}</button>
                <button type="button" onClick={() => setManage(null)}>Cancel</button></div>
            </form>}
          </article>)}
        </div>}
      </section>}
      {page === "generate" && <div className="three-d-layout">
        <section className="three-d-panel three-d-references">
          <h2>{t("Immagini di riferimento", "Reference images")}</h2>
          <div className="three-d-slots">{views.map(view => <ReferenceSlot key={view} view={view} file={images[view]} onFile={file => selectImage(view, file)} disabled={working} t={t} />)}</div>
          <p className="three-d-muted">PNG, JPG, WEBP · 24 MB {t("per immagine", "per image")}</p>
          {!multiple && referenceCount > 1 && <p className="three-d-notice">{t("La vista frontale genera la mesh. Le viste aggiuntive rimangono nel confronto.", "The front view generates the mesh. Extra views remain available for comparison.")}</p>}
          {multiple && <p className="three-d-muted">{t("Servono almeno due viste con la stessa scala, luce e altezza di ripresa.", "Use at least two views with matching scale, lighting and camera elevation.")}</p>}
          <Check checked={settings.removeBackground} onChange={removeBackground => setSettings(old => ({ ...old, removeBackground }))} disabled={working}>
            {t("Rimuovi sfondo in locale", "Remove background locally")}
          </Check>
          <label>{t("Nome progetto", "Project name")}<input value={name} maxLength={120} disabled={working}
            placeholder={images.front?.name.replace(/\.[^.]+$/, "") ?? t("Dal nome del file", "From file name")} onChange={event => setName(event.target.value)} /></label>
        </section>
        <div className="three-d-preview-stack">
          <section className={`three-d-panel three-d-preview${fullscreen ? " three-d-fullscreen" : ""}`} aria-label={t("Anteprima 3D", "3D preview")}>
            <header className="three-d-section-heading">
              <div><h2>{t("Anteprima 3D", "3D preview")}</h2>{project && <p>{project.name}</p>}</div>
              <div className="three-d-actions">
                <button type="button" disabled={working || !meshAvailable} onClick={() => { void importModel(); }}>{t("Importa GLB", "Import GLB")}</button>
                <button type="button" aria-pressed={fullscreen} onClick={() => setFullscreen(old => !old)}>{fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
              </div>
            </header>
            <div className="three-d-toolbar">
              <label className="three-d-inline">{t("Modalità", "Mode")}<select value={display} onChange={event => setDisplay(event.target.value as Display)}>
                {displays.map(value => <option key={value}>{value}</option>)}
              </select></label>
              <label className="three-d-inline">{t("Vista", "View")}<select value={camera.view} onChange={event => angle(event.target.value as CameraView)}>
                {angles.map(value => <option key={value} value={value}>{value === "reset" ? "Reset camera" : value in viewLabels ? viewLabels[value as View] : `${value[0]?.toUpperCase()}${value.slice(1)} view`}</option>)}
              </select></label>
              <button type="button" title="Reset camera" onClick={() => angle("reset")}>↺</button>
              <Check checked={grid} onChange={setGrid}>{t("Griglia", "Grid")}</Check><Check checked={rotate} onChange={setRotate}>{t("Rotazione", "Auto-rotate")}</Check>
            </div>
            <div className={`three-d-compare${comparison ? " split" : ""}`}>
              {comparison && <div className="three-d-comparison-image">
                {ref && project ? <AssetImage project={project.id} asset={ref} alt={viewLabels[comparison]} /> : <p>{t("Nessuna immagine per questa vista.", "No reference for this view.")}</p>}
              </div>}
              <ThreeDPreviewRenderer data={data} loading={loading} display={display} camera={camera} grid={grid} autoRotate={rotate}
                background={background} light={light} surface={surface} emptyText={t("Genera un modello o importa un GLB.", "Generate a model or import a GLB.")} />
            </div>
            <div className="three-d-toolbar three-d-view-settings">
              <label className="three-d-inline">{t("Sfondo", "Background")}<input type="color" value={background} onChange={event => setBackground(event.target.value)} /></label>
              <label className="three-d-inline">{t("Luce", "Light")}<input type="range" min="10" max="160" value={light} onChange={event => setLight(Number(event.target.value))} /></label>
              <label className="three-d-inline">{t("Confronta", "Compare")}<select disabled={!project || !Object.keys(project.references).length} value={comparison ?? ""} onChange={event => {
                const value = event.target.value as View | "";
                setComparison(value || null);
                if (value) { angle(value); setRotate(false); }
              }}><option value="">{t("Disattivato", "Off")}</option>
                {views.map(view => <option key={view} value={view} disabled={!project?.references[view]}>{viewLabels[view]}</option>)}
              </select></label>
            </div>
            {current && <ModelMetrics stats={current.stats} t={t} />}
          </section>
          {project && <section className="three-d-panel three-d-output">
            <h2>{t("Versioni ed esportazione", "Versions and export")}</h2>
            <div className="three-d-toolbar">
              <label className="three-d-inline">{t("Versione", "Version")}<select value={version} onChange={event => { setSurface("Original"); open(project, event.target.value); }}>
                <option value="original">Original</option>
                {project.versions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
              <label className="three-d-inline">{t("Materiale", "Material")}<select value={surfaceName} onChange={event => setSurface(event.target.value as SurfaceName)}>
                {Object.keys(surfaces).map(value => <option key={value}>{value}</option>)}
              </select></label>
              {surfaceName === "Custom Color" && <input type="color" aria-label={t("Colore materiale", "Material color")} value={custom} onChange={event => setCustom(event.target.value)} />}
              <label className="three-d-inline">{t("Formato", "Format")}<select value={format} onChange={event => setFormat(event.target.value as Format)}>
                {formats.map(([value, label]) => <option key={value} value={value} disabled={value === "fbx" && !host?.blender}>{label}</option>)}
              </select></label>
              <button type="button" className="three-d-primary" disabled={working || startingExport || !meshAvailable}
                onClick={() => { void exportModel(); }}>{exporting ? t("Esportazione…", "Exporting…") : t("Esporta", "Export")}</button>
            </div>
            {(exporting || exportResult || exportJob?.error) && <div className="three-d-export-status" role="status">
              {exporting ? t("Preparazione del file…", "Preparing the file…") : exportResult && exportJob
                ? ("fileName" in exportResult
                  ? <a href={downloadUrl(exportJob.id)} download={exportResult.fileName}>{t("Scarica", "Download")} {exportResult.fileName} · {formatBytes(exportResult.bytes)}</a>
                  : <span title={exportResult.path}>{t("File salvato", "File saved")} · {formatBytes(exportResult.bytes)}</span>)
                : exportJob?.error}
            </div>}
            {project.seed !== undefined && <p className="three-d-muted">{project.engineVersion} · Seed {project.seed} · {Math.round(project.durationSeconds ?? 0)} s</p>}
          </section>}
          {project && <MeshOptimization key={project.id} project={project} version={version} busy={working || !meshAvailable}
            hasBlender={Boolean(host?.blender)} surface={surface} run={run} t={t} />}
        </div>
        <section className="three-d-panel three-d-generation">
          <h2>{t("Generazione", "Generation")}</h2>
          <fieldset disabled={working}>
            <label>{t("Motore", "Engine")}<select value={mode} onChange={event => selectEngine(event.target.value as GenerationMode)}>
              <option value="tripo">Single Image · TripoSR MLX</option>
              <option value="single">Single Image · TRELLIS.2 MLX</option>
              <option value="mlx-multi">Multi-Image · TRELLIS.2 MLX (experimental)</option>
              <option value="multi">Multi-View · TRELLIS.2 MPS (azimuth)</option>
            </select></label>
            {currentEngine && !currentEngine.supported && <div className="three-d-notice"><p>{currentEngine.reason}</p>
              {engine === "multi" && host?.engines.some(item => item.id === "single" && item.supported)
                && <button type="button" onClick={() => selectEngine("mlx-multi")}>TRELLIS.2 Multi-Image MLX</button>}</div>}
            {mlxMulti && <p className="three-d-muted">{t("Combina da 2 a 4 immagini senza imporre gli angoli di ripresa. Usa lo stesso runtime e gli stessi pesi di TRELLIS.2 MLX.", "Combines 2–4 images without enforcing camera angles. Uses the same runtime and weights as TRELLIS.2 MLX.")}</p>}
            {currentEngine?.supported && !currentEngine.ready && <button type="button" onClick={() => setPage("engines")}>
              {currentEngine.runtimeInstalled ? t("Completa il download dei pesi", "Complete the weights download") : t("Installa motore e pesi", "Install engine and weights")}
            </button>}
            {engine === "tripo" && <p className="three-d-muted">{t("Pesi pubblici. La mesh usa colori dei vertici o una texture di colore base.", "Public weights. Meshes use vertex colors or a baked base-color texture.")}</p>}
            <label>Preset<select value={preset} onChange={event => selectPreset(event.target.value as Preset)}>
              {(Object.keys(presets) as Preset[]).map(value => <option key={value} disabled={lowMemory && engine !== "tripo" && value === "Ultra"}>{value}</option>)}
            </select></label>
            <div className="three-d-preset-summary">
              <span>{settings.resolution} <small>{t("geometria", "geometry")}</small></span>
              {engine !== "tripo" && <span>{settings.steps || "—"} <small>steps</small></span>}
              <span>{settings.textureSize} <small>px texture</small></span>
            </div>
            {(settings.resolution > 512 || settings.textureSize > 1024 || engine === "tripo" && settings.resolution >= 192) && <p className="three-d-notice">{t("Carico elevato su memoria e GPU. Usa Preview per il primo tentativo.", "High GPU and memory use. Start with Preview on constrained Macs.")}</p>}
            {preset === "Statue" && <p className="three-d-muted">{t("Finitura opaca e target geometrico elevato. Puoi cambiare il materiale in anteprima.", "Opaque finish with a higher geometry target. Change the material in the preview.")}</p>}
            <AdvancedSettings engine={engine} settings={settings} resolution={resolutions} textures={textures}
              update={(patch: Partial<GenerationSettings>) => setSettings(old => ({ ...old, ...patch }))} t={t} />
            <button type="button" className="three-d-primary three-d-generate" disabled={!canGenerate} onClick={() => { void generate(); }}>
              {encoding ? t("Preparazione immagini…", "Preparing images…") : t("Genera modello", "Generate model")}
            </button>
          </fieldset>
        </section>
      </div>}
      {job && <Progress job={job} t={t} onError={setError} />}
    </div>
  </main>;
}
