import { isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import { SocialIcon } from "../components/StudioIcons";
import { ensureSongPlayerRuntime, getSongPlayerRuntimeSetup, type SongPlayerRuntimeSetup } from "../services/song-player-native";
import { useUiPreferences } from "../services/ui-preferences";
import { playlistUrl, usePlaylistDownload } from "./download";
import "./playlist.css";

const resolutions = [240, 360, 480, 720, 1080, 1440, 2160];
const frameRates = [24, 25, 30, 48, 50, 60];

export function PlaylistWorkspace({ onHome }: { onHome: () => void }) {
  const { language } = useUiPreferences();
  const t = (it: string, en: string) => language === "it" ? it : en;
  const native = isTauri();
  const { settings, directory, job, pendingJobId, savedOnDisk, result, busy, cancelling, error, update, setDirectory, clearError, start, cancel } = usePlaylistDownload();
  const [choosing, setChoosing] = useState(false);
  const [setup, setSetup] = useState<SongPlayerRuntimeSetup | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const installing = setup?.status === "installing";
  const runtimeError = error && /runtime song player|yt.dlp.*installat|yt.dlp.ejs/i.test(error);
  const validDelay = Number.isInteger(settings.delaySeconds) && settings.delaySeconds >= 0 && settings.delaySeconds <= 300;
  const validStart = Number.isSafeInteger(settings.startAt) && settings.startAt >= 1 && settings.startAt <= 4294967295;
  const validURL = Boolean(playlistUrl(settings.youtubeUrl));
  const locked = busy || installing || choosing;
  const canChooseDirectory = native || typeof window.showDirectoryPicker === "function";
  const destination = native ? settings.outputDirectory : directory?.name;

  useEffect(() => {
    if (!installing) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await getSongPlayerRuntimeSetup();
        if (!active) return;
        setSetup(status);
        if (status.status === "installing") timer = setTimeout(poll, 800);
        if (status.status === "ready") clearError();
      } catch (reason) {
        if (active) {
          setSetup(null);
          setFormError(String(reason));
        }
      }
    };
    timer = setTimeout(poll, 800);
    return () => { active = false; clearTimeout(timer); };
  }, [clearError, installing]);

  async function chooseDirectory() {
    setChoosing(true);
    setFormError(null);
    try {
      if (native) {
        const path = await open({ directory: true, multiple: false });
        if (typeof path === "string") update({ outputDirectory: path });
      } else if (window.showDirectoryPicker) {
        setDirectory(await window.showDirectoryPicker({ mode: "readwrite" }));
      }
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) setFormError(String(reason));
    } finally {
      setChoosing(false);
    }
  }

  async function setupRuntime() {
    setFormError(null);
    try { setSetup(await ensureSongPlayerRuntime()); }
    catch (reason) { setFormError(String(reason)); }
  }

  return <main className="studio-home playlist-workspace" data-ui-copy>
    <header className="playlist-workspace__topbar">
      <button type="button" onClick={onHome}>← {t("Aree", "Areas")}</button>
    </header>
    <div className="playlist-workspace__content">
      <header className="playlist-workspace__heading">
        <span className="studio-area-card__icon"><SocialIcon kind="youtube" /></span>
        <div>
          <h1>YouTube Playlist</h1>
          <p>{t("Scarica i video di una playlist in MP4.", "Download the videos in a playlist as MP4 files.")}</p>
        </div>
      </header>
      <form className="playlist-workspace__panel" onSubmit={event => {
        event.preventDefault();
        setFormError(null);
        void start();
      }}>
        <label>{t("Link della playlist", "Playlist link")}
          <input type="url" required value={settings.youtubeUrl} onChange={event => update({ youtubeUrl: event.target.value })}
            disabled={locked} placeholder="https://www.youtube.com/playlist?list=…" aria-invalid={Boolean(settings.youtubeUrl) && !validURL}
            aria-describedby={settings.youtubeUrl && !validURL ? "playlist-url-error" : undefined} />
        </label>
        {settings.youtubeUrl && !validURL && <p id="playlist-url-error" className="playlist-workspace__hint">
          {t("Inserisci un link YouTube che contenga il parametro list.", "Enter a YouTube link with a list parameter.")}
        </p>}
        <div className="playlist-workspace__options">
          <label>{t("Risoluzione finale", "Output resolution")}
            <select value={settings.resolution} disabled={locked} onChange={event => update({ resolution: Number(event.target.value) })}>
              {resolutions.map(value => <option key={value} value={value}>{value}p</option>)}
            </select>
          </label>
          <label>{t("Frame rate finale", "Output frame rate")}
            <select value={settings.fps} disabled={locked} onChange={event => update({ fps: Number(event.target.value) })}>
              {frameRates.map(value => <option key={value} value={value}>{value} fps</option>)}
            </select>
          </label>
          <label>{t("Pausa tra i video (s)", "Pause between videos (s)")}
            <input type="number" min={0} max={300} step={1} required value={Number.isNaN(settings.delaySeconds) ? "" : settings.delaySeconds}
              disabled={locked} onChange={event => update({ delaySeconds: event.target.valueAsNumber })} aria-describedby="playlist-pause-hint" />
          </label>
          <label>{t("Inizia dal video", "Start at video")}
            <input type="number" min={1} max={4294967295} step={1} required value={Number.isNaN(settings.startAt) ? "" : settings.startAt}
              disabled={locked} onChange={event => update({ startAt: event.target.valueAsNumber })} />
          </label>
        </div>
        <p className="playlist-workspace__hint">{t("La risoluzione si riferisce al lato corto. Le proporzioni del video restano intatte.", "Resolution refers to the shorter edge. Each video keeps its aspect ratio.")}</p>
        <p id="playlist-pause-hint" className="playlist-workspace__hint">{t("Parti da 30 secondi. I video vengono scaricati uno alla volta.", "Start with 30 seconds. Videos download one at a time.")}</p>
        <div className="playlist-workspace__destination">
          <button type="button" disabled={locked || !canChooseDirectory} onClick={() => void chooseDirectory()}>{t("Scegli cartella", "Choose folder")}</button>
          <span>{destination || t("Ogni MP4 viene salvato nella cartella appena è pronto.", "Each MP4 is saved to the folder as soon as it is ready.")}</span>
        </div>
        {!canChooseDirectory && <p className="playlist-workspace__hint">
          {t("Apri Studio in Chrome o Edge per scegliere una cartella di destinazione.", "Open Studio in Chrome or Edge to choose a destination folder.")}
        </p>}
        <div className="playlist-workspace__actions">
          {!native && pendingJobId && !busy
            ? <button type="button" className="playlist-workspace__primary" disabled={locked || !directory} onClick={() => void start(true)}>
              {t("Riprendi salvataggio", "Resume saving")}
            </button>
            : <button type="submit" className="playlist-workspace__primary" disabled={locked || !validURL || !validDelay || !validStart || !destination}>
              {t("Avvia download", "Start download")}
            </button>}
          {busy && <button type="button" disabled={!job || cancelling} onClick={() => void cancel()}>{t("Annulla", "Cancel")}</button>}
        </div>
        {(formError || error) && <p role="alert" className="playlist-workspace__error">{formError || error}</p>}
        {runtimeError && (native ? setup?.status !== "ready" && <button type="button" disabled={locked} onClick={() => void setupRuntime()}>
          {t("Prepara motore locale", "Set up local runtime")}
        </button> : <p className="playlist-workspace__hint">{t("Aggiorna il runtime con", "Update the runtime with")} <code>npm run song-player:setup</code>.</p>)}
        {setup && <p role="status">{setup.message}{installing ? ` · ${setup.progress}%` : ""}{setup.error ? ` · ${setup.error}` : ""}</p>}
      </form>
      {(busy || savedOnDisk > 0 || job?.status === "cancelled" || result) && <section className="playlist-workspace__panel" aria-label={t("Stato del download", "Download status")}>
        {busy && <>
          <p role="status">{cancelling ? t("Annullamento…", "Cancelling…") : job?.message || t("Caricamento playlist…", "Loading playlist…")}</p>
          <progress aria-label={t("Avanzamento playlist", "Playlist progress")} value={job?.progress ?? 0} max={1} />
        </>}
        {!native && savedOnDisk > 0 && !result && <p role="status">{t(`MP4 salvati sul disco · ${savedOnDisk}`, `MP4 files saved to disk · ${savedOnDisk}`)}</p>}
        {!busy && job?.status === "cancelled" && <p role="status">{t("Download annullato.", "Download cancelled.")}</p>}
        {!busy && result && <>
          {result.rateLimited && <p role="alert" className="playlist-workspace__error">
            {t("YouTube ha limitato le richieste (HTTP 429). La coda si è fermata.", "YouTube rate-limited the requests (HTTP 429). The queue stopped.")}
          </p>}
          {result.total > 0 && <p role="status">{t(`${result.saved} MP4 pronti su ${result.total} · ${result.failed} con errori`, `${result.saved} of ${result.total} MP4 files ready · ${result.failed} with errors`)}</p>}
          {native && result.saved > 0 && <p className="playlist-workspace__path">{result.outputDirectory}</p>}
          {result.failures.length > 0 && <details>
            <summary>{t("Dettagli dei video non scaricati", "Details for videos that could not be downloaded")}</summary>
            <ul>{result.failures.map(failure => <li key={failure.index}><strong>{failure.title}</strong><br />{failure.error}</li>)}</ul>
          </details>}
        </>}
      </section>}
    </div>
  </main>;
}
