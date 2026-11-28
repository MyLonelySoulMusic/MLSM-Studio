# MLSM Studio

[English](README.md) · **Italiano**

![Schermata di benvenuto di MLSM Studio](docs/screenshots/01-welcome.png)

**MLSM Studio — My Lonely Soul Music Studio** è una suite desktop creativa, local-first e multipiattaforma per produrre contenuti audio, video e data-driven in un unico ambiente. Riunisce visualizer audio-reattivi, montaggio multitraccia, restauro e upscaling, elaborazione musicale, trascrizione, lipsync, automazione editoriale e dashboard interattive.

L’applicazione usa un’interfaccia React/Vite dentro una shell Tauri e avvia servizi Python isolati soltanto quando una funzione ne ha bisogno. I media, i progetti, le cache dei modelli e i database applicativi restano sul computer; una connessione esterna viene usata solo per operazioni esplicite come endpoint Gradio/Colab, provider LLM configurati, pubblicazione WordPress, download di modelli o cartografia OpenStreetMap.

> MLSM Studio è un progetto in evoluzione. Prima di lavorare su materiale importante conserva sempre una copia dei file sorgente e verifica l’output finale.

## Indice

- [Panoramica](#panoramica)
- [Aree di lavoro](#aree-di-lavoro)
- [Installazione](#installazione)
- [Primo avvio](#primo-avvio)
- [Flusso di lavoro](#flusso-di-lavoro)
- [Dati, privacy e persistenza](#dati-privacy-e-persistenza)
- [Architettura](#architettura)
- [Sviluppo e test](#sviluppo-e-test)
- [Packaging desktop](#packaging-desktop)
- [Risoluzione dei problemi](#risoluzione-dei-problemi)
- [Documentazione tecnica](#documentazione-tecnica)

## Panoramica

MLSM Studio è progettato attorno a quattro principi:

- **un solo ecosistema:** le diverse aree condividono tema, lingua, gestione dei progetti, Memory e componenti di esportazione;
- **elaborazione locale quando possibile:** FFmpeg, Python, WebAudio, WebCodecs, Metal/MPS, CUDA e CPU vengono selezionati in base al dispositivo e alla modalità;
- **output verificabile:** gli export video vengono ricostruiti offline, frame per frame, invece di registrare la preview in tempo reale;
- **runtime isolati:** le dipendenze Python incompatibili tra loro vivono in ambienti separati e non vengono aggiunte al repository.

![Home con la selezione delle aree di MLSM Studio](docs/screenshots/02-home-areas.png)

### Funzioni principali

| Ambito | Funzioni |
| --- | --- |
| Creazione visuale | Visualizer audio-reattivi, scene 3D, composizioni verticali/orizzontali, sottotitoli cinetici e animazioni narrative. |
| Foto e video | Rimozione watermark autorizzata, upscaling di immagini e video, batch fotografico e incremento del frame rate. |
| Montaggio | Timeline multitraccia, compositing, effetti, transizioni, automazioni, regolazione colore e mix audio. |
| Musica e voce | Quantizzazione, allineamento stem, restauro, mastering, trascrizione Whisper, revisione LLM opzionale e separazione vocale. |
| Dati | Import CSV/TXT/Excel, campi calcolati, filtri, dashboard multi-tab, mappe, pivot e animazioni temporali. |
| Pubblicazione | Coda editoriale WordPress, pianificazione, libreria Spotify/YouTube e statistiche di utilizzo. |
| Memoria locale | Catalogazione semantica e ricerca in linguaggio naturale di file e cartelle senza duplicare gli originali. |

### Galleria

| Sound Animation | Photo & Video Studio |
| --- | --- |
| ![Editor Sound Animation](docs/screenshots/03-sound-animation.png) | ![Editor Photo e Video](docs/screenshots/04-photo-video-studio.png) |

| Video Editor | Music · AI Quantizer |
| --- | --- |
| ![Video Editor multitraccia](docs/screenshots/05-video-editor.png) | ![Preparazione del runtime AI Quantizer](docs/screenshots/06-ai-quantizer.png) |

<details>
<summary><strong>Memory · archivio semantico locale</strong></summary>

![Interfaccia Memory](docs/screenshots/07-memory.png)

</details>

## Aree di lavoro

La Home espone dodici aree. Il pulsante **Home** riporta alla selezione senza dover riavviare l’app; **Memory**, **Impostazioni**, lingua e tema sono disponibili dalla barra principale.

### 1. Sound Animation

L’area creativa per visualizer, storie animate e tipografia sincronizzata alla musica.

- visualizer come **Instrumental Falling**, **Cover Sphere**, **Stereo Unfold**, **Cube Animation**, **Overlay Spectral**, **Cassette Desk** e **Song Player**;
- composizione **From 9:16 to 16:9** per trasformare video verticali in layout orizzontali;
- modalità narrative e personaggi come **Teddy Walk** e **Teddy Sing**;
- **Comments Invasion**, **Circular Spectrum Auto Detector**, **Pro Subtitles** e **Pixels Subtitles**;
- analisi di beat, energia, spettro stereo, fonemi e palette;
- preview sincronizzata, timeline e export offline deterministico.

**Compatibilità audio From 9:16 to 16:9:** l’audio già AAC viene copiato senza ricodifica quando la sua timeline lo consente. Per gli altri casi viene usato l’encoder AAC nativo oppure, automaticamente, il [fallback software Mediabunny incluso nell’app](https://mediabunny.dev/guide/extensions/aac-encoder). Su Windows e Mac non servono servizi esterni o installazioni manuali di codec; i canali stereo vengono conservati.

Consulta la guida dedicata: [Sound Animation](docs/sound-animation.md).

### 2. Photo & Video Studio

Strumenti di restauro e miglioramento per fotografie e video.

- **Static Watermark Remover** per contenuti che possiedi o sei autorizzato a modificare, con riferimento fotografico o video pulito sincronizzato e riallineato fotogramma per fotogramma;
- **Upscaler** per foto e video con Canvas Enhanced, Real-ESRGAN e RealESRNet;
- backend locale con selezione automatica CUDA, Metal/MPS o CPU e percorso remoto opzionale Gradio/Colab;
- **MLX-DLSS 5** opzionale su Apple Silicon, con backend Metal isolato e modello NVIDIA importato dall’utente;
- batch di fotografie, confronto prima/dopo, regolazioni colore, fusione con l’originale e risoluzione personalizzata;
- **Frame Booster** con metodi FFmpeg, conservazione dell’audio e verifica di durata, geometria e frame rate.

I pesi proprietari NVIDIA non sono inclusi. La configurazione MLX-DLSS richiede un modello autorizzato, ad esempio `nvngx_dlssnr.dll` per estrarre Neural Rendering; il file viene conservato nel runtime locale e resta fuori da Git.

Consulta la guida dedicata: [Photo & Video Studio](docs/photo-video-studio.md).

### 3. Video Editor

Editor multitraccia con livelli equivalenti e compositing non distruttivo.

- media bin con drag-and-drop per video, immagini e audio;
- spostamento, trim, split, reverse, snap, riordino e blocco delle tracce;
- effetti, transizioni e correzione colore con Inspector contestuale;
- trasformazioni, opacità, blend mode, velocità e curve di automazione;
- mix audio con volume, pan, EQ, compressore, fade e inviluppi;
- export offline con mix audio separato e interpolazione frame opzionale.

Consulta la guida dedicata: [Video Editor](docs/video-editor.md).

### 4. Music · AI Quantizer

Pipeline guidata per preparare master e stem mantenendo il pitch.

Il percorso operativo è **Importa → Quantizza → Allinea → Restauro → Master → Esporta**. Ogni fase deve essere applicata oppure saltata esplicitamente prima di procedere; l’ascolto non parte automaticamente al termine di un’elaborazione.

- rilevamento del tempo e mappa di warp condivisa;
- allineamento DAW senza ripetere la quantizzazione;
- confronto waveform e marker prima/dopo;
- restauro e mastering facoltativi;
- AI Forensics separata dal flusso principale;
- esportazione ZIP con stato e avanzamento visibili.

Consulta la guida dedicata: [Music · AI Quantizer](docs/music.md).

### 5. MLSM POST LIPSYNC

Riallinea un video già cantato alla voce del master definitivo. La pipeline separa la voce, misura la trascrizione temporale, costruisce anchor parola-per-parola e applica una time-map monotona, mantenendo il processo verificabile prima dell’export.

### 6. Audio

Workspace per trascrizione e produzione vocale.

- trascrizione locale di audio e video con modelli Whisper selezionabili;
- scelta della lingua oppure riconoscimento automatico;
- esportazione SRT, VTT, TXT e JSON Whisper completo;
- revisione LLM **disattivata di default**, attivabile solo dopo aver inserito il testo originale;
- revisore locale oppure provider API abilitato nelle Impostazioni;
- separazione della voce dal mix con Demucs `htdemucs` ed export WAV.

### 7. Stickman

Area dedicata alle animazioni grafiche stilizzate. La modalità **Bivio** usa i colori base MLSM (`#FF4F9A`, `#211B1F` e carta/strada bianca), consente di personalizzare scena e testo ed esporta un video verticale a 720p o 1080p, 24 o 30 fps.

### 8. MLSM AutoPost

Automazione editoriale locale per WordPress.

- import o incolla di documenti JSON fino a 500 articoli;
- assegnazione per articolo a uno o più blog e categorie;
- coda persistente, pubblicazione immediata o pianificata, pausa, retry e cancellazione completa;
- gestione multi-sito con Application Password per WordPress locale o self-hosted e access token OAuth per WordPress.com (piano gratuito), con credenziali cifrate localmente;
- libreria musicale Spotify/YouTube con priorità, regole, backup e ripristino;
- statistiche sugli embed pubblicati e registro attività.

AutoPost usa l’API del sito per WordPress locale o self-hosted e l’API di WordPress.com per i siti ospitati. Contatta anche i provider dei media quando serve.

### 9. Reports

Ambiente visuale in stile BI per costruire dashboard partendo da **CSV, file di testo ed Excel**.

- dataset sostituibili o estendibili tramite append, con gestione dei singoli file sorgente;
- anteprima dati e campi calcolati tramite **MLSM Formula**, anche con formule aggregate come `SUM(a) / SUM(b)`;
- assistenza LLM opzionale alla scrittura delle formule;
- KPI, barre orizzontali e verticali, linee, area, ciambella, dispersione, mappe, tabella, pivot e testo;
- somma, media, conteggio, distinti, mediana, minimo, massimo, intervallo, varianza e deviazione standard;
- formati numerici, percentuali e valute, assi e tick configurabili;
- raggruppamento temporale, ordinamento, prime o ultime N categorie;
- layout a righe, larghezze manuali, numero personalizzato di elementi e dashboard multi-tab;
- filtri globali o associati a widget specifici, con valore iniziale e opzione `(All)` configurabili;
- animazioni **Time Series** e **Corsa delle barre**, per periodo o cumulative;
- salvataggio nell’archivio locale condiviso, import/export JSON e URL di sola visualizzazione;
- export HTML autonomo con codice `iframe` pronto da copiare. Le mappe esportate usano Leaflet e tile OpenStreetMap e richiedono Internet.

### 10. Post-it

Archivio privato di note, link e flussi: i link restano nei dati locali dell’app, non nel repository. I post-it possono essere collegati in sequenze e ricercati semanticamente.

### 11. Streamer Audio Viewer

Workspace di ascolto e analisi audio stereo. Importa più file locali (anche trascinandoli), aggiungi link Spotify o YouTube, riordina la coda e salvala tra i preferiti. L’avanzamento automatico è opzionale: di default la riproduzione si ferma alla fine di ogni brano. Nessun brano parte da solo all’apertura dell’area.

Il lettore locale invia il PCM decodificato direttamente al motore condiviso di analisi; non richiede permessi di cattura. Per analizzare l’audio proveniente da Spotify, YouTube o altre app, seleziona esplicitamente una sorgente di cattura: **ScreenCaptureKit** su macOS, **WASAPI loopback** su Windows dove disponibile. I player ufficiali forniscono riproduzione e metadati, non il PCM; MLSM non scarica né aggira stream protetti. Il microfono non viene attivato automaticamente.

Gli undici moduli includono spettro stereo, peak e true peak, LUFS, immagine stereo, correlazione di fase, spettrogramma, oscilloscopio, dinamica, distribuzione tonale, informazioni del brano e giradischi. Posizione, dimensione e visibilità dei moduli si salvano localmente. Le misure provengono dal segnale audio reale: se non è disponibile, l’interfaccia indica l’attesa del segnale.

Le copertine YouTube vengono ritagliate in un quadrato centrale, eliminando i lati del 16:9 e le bande delle miniature 4:3. **Onde reattive** nella barra dell’analisi attiva o disattiva una superficie d’acqua rosa condivisa: aperture stereo improvvise e forti variazioni peak/true peak generano più creste dai rispettivi widget. Le onde interferiscono prima dell’illuminazione e si smorzano gradualmente. La preferenza resta locale e vale anche a schermo intero; il rendering WebGL ha un fallback software con risorse limitate, rispetta il movimento ridotto e non modifica riproduzione o misure audio.

La cattura resta attiva solo nell’area Streamer e si interrompe quando si esce o si preme **Ferma cattura**. I dati PCM acquisiti sono elaborati sul dispositivo, mai inviati a servizi esterni e registrati soltanto dopo consenso esplicito. Nel browser la cattura di sistema è disponibile soltanto se il browser espone l’audio condiviso.

**Registra**, accanto a Play, prepara una registrazione locale: scegli la **scheda/finestra di MLSM Studio**, poi premi Play. Per YouTube/Spotify, abilita prima l’analisi audio di sistema. Pausa sospende la registrazione; Stop o la fine di una coda senza avanzamento automatico la finalizzano. I widget a schermo intero mantengono l’audio e vengono registrati normalmente. Le registrazioni offrono **Salva video** (con audio stereo) e **Salva audio WAV** (Float32 non compresso alla frequenza ricevuta, prima del volume di ascolto), e restano disponibili localmente riaprendo l’area. Eliminare una registrazione rimuove i suoi file locali, non il brano sorgente.

La cattura video usa i permessi di condivisione schermo di Chrome/Edge su Mac e Windows; nei runtime dell’app non compatibili viene spiegato di aprire l’area nel browser. Vengono richiesti fino a 4K/60 fps e un codec ad alto bitrate (preferenza VP9/Opus, alternative VP8/MP4); l’interfaccia mostra dimensioni, FPS e bitrate effettivi. Non viene inventata qualità assente nella sorgente. I blocchi vengono scritti nell’archivio privato del browser, senza accumulare il video intero in RAM e senza finire nel repository. Mantieni spazio libero ed esporta le registrazioni importanti prima di cancellare i dati del sito/browser. Il WAV separato conserva i campioni ricevuti e non include gli intervalli privi di PCM. Registra soltanto sorgenti che sei autorizzato a utilizzare; nessun download o aggiramento di stream protetti.

Il widget del giradischi include la trascrizione locale **Whisper-Streaming**: le parole provvisorie si correggono con l’arrivo di altro audio, poi vengono confermate. Apple Silicon usa MLX; Windows usa Faster-Whisper con CUDA quando supportata e ripiego CPU INT8. Il primo utilizzo prepara il motore e scarica i pesi multilingua mostrando l’avanzamento. Modelli e runtime ufficiale, fissato a una revisione verificata, restano nella cache esterna al repository. L’audio in attesa viene conservato; se il motore non riesce a tenere il passo viene mostrato un errore, senza saltare silenziosamente blocchi. La precisione sul cantato e il ritardo dipendono dal brano e dall’hardware. Disattivando il testo o uscendo dall’area si chiude il processo; una pausa lunga libera la memoria del modello.

### 12. Documentation

La guida bilingue integrata descrive le aree, i flussi e le funzioni operative dell’app. La barra di ricerca accetta anche una descrizione libera del risultato desiderato: mostra subito le corrispondenze testuali, quindi le riordina semanticamente con **MiniLM multilingue** locale.

- il modello viene caricato soltanto dopo una ricerca, non all’avvio dell’app;
- WebGPU viene usata quando realmente disponibile, con fallback WASM verificato;
- query e indice restano sul dispositivo e non vengono inviati a provider esterni;
- se il modello non è disponibile, la ricerca lessicale continua a funzionare;
- ogni risultato porta alla sezione o alla funzione pertinente.

![Documentation con ricerca intelligente locale](docs/screenshots/08-documentation.png)

## Installazione

### Requisiti di base

Gli installer preparano automaticamente quasi tutto il necessario. Prima di iniziare servono:

| Piattaforma | Requisito iniziale |
| --- | --- |
| macOS | Accesso a Internet e Xcode Command Line Tools. Lo script installa Homebrew se manca. |
| Windows | Windows Package Manager (`winget`), incluso in **App Installer**, e accesso a Internet. |

Il setup installa o verifica:

- Node.js (`>= 22.12`) e le dipendenze npm esatte del lockfile;
- **Python 3.11** e quattro virtual environment isolati;
- FFmpeg e FFprobe;
- Rubber Band;
- Rust/Cargo e dipendenze Tauri;
- CMake e Ninja su macOS;
- WebView2 e Visual Studio Build Tools su Windows.

I modelli AI pesanti non vengono versionati nel repository: vengono scaricati al primo utilizzo quando la licenza lo consente, quindi riutilizzati dalla cache locale.

### macOS

Dalla root del repository:

```bash
bash scripts/macos/install.sh
scripts/macos/launch.sh
```

Se macOS apre l’installazione dei Command Line Tools, completala e rilancia `install.sh`. Le funzioni MLX-DLSS richiedono Xcode completo, il compilatore Metal e una copia autorizzata del modello NVIDIA; non sono necessarie per usare il resto dell’app.

### Windows

Dal Prompt dei comandi:

```bat
scripts\windows\install.bat
scripts\windows\launch.bat
```

Dopo un `git pull`, il launcher confronta automaticamente manifest e lockfile con l’ultima preparazione riuscita. Se le dipendenze sono cambiate esegue `npm ci --include=dev`; se sono cambiati i sorgenti o manca la build esegue `npm run build`. Al primo avvio successivo all’introduzione di questo controllo il marker non esiste ancora: per sicurezza vengono eseguiti entrambi i comandi. Lo stato è salvato soltanto in `node_modules/.cache/mlsm-studio/` e non viene versionato. Se uno dei due comandi fallisce, l’app non viene avviata e resta visibile l’errore reale.

Da PowerShell usa il prefisso `./`:

```powershell
./scripts/windows/install.bat
./scripts/windows/launch.bat
```

Rubber Band viene installato tramite MSYS2 in `C:\msys64\ucrt64\bin`; lo script aggiorna il PATH utente e l’app conosce anche il percorso nativo. Non è necessario creare manualmente `C:\Tools`.

### Verifica dell’installazione

Al termine, oppure per diagnosticare una macchina già configurata:

```bash
npm run install:verify
```

La verifica controlla Node, dipendenze JavaScript, Python 3.11, virtual environment, import Python, FFmpeg/FFprobe, Rubber Band e toolchain richiesta. L’installer mostra il messaggio di completamento solo dopo che questi controlli hanno avuto esito positivo.

### Ripristino mirato

Il pannello **Impostazioni → Restore** verifica prima ogni componente e ripara soltanto i controlli falliti; quelli già pronti vengono saltati. Dalla root del repository puoi vedere il piano senza modificare nulla:

```bash
node tools/repair_installation.cjs --dry-run
```

Per eseguire la riparazione, ometti `--dry-run`:

```bash
node tools/repair_installation.cjs
```

Al termine viene eseguita una nuova verifica. Il comando usa Node direttamente: per riparare i soli ambienti Python non richiede npm e non reinstalla i runtime già pronti. I log mostrano ogni componente saltato, riparato o ancora non disponibile.

## Primo avvio

1. Avvia MLSM Studio con lo script della tua piattaforma.
2. Premi **Entra nello Studio** e scegli un’area dalla Home.
3. Apri **Impostazioni** per selezionare lingua, tema ed eventuali provider LLM.
4. Importa un media o un dataset; l’app prepara il runtime richiesto e mostra lo stato dell’operazione.
5. Per i modelli locali, attendi il download iniziale: gli avvii successivi usano la cache.

L’ambiente di sviluppo è disponibile su `http://localhost:1420` quando viene eseguito `npm run dev`. Build e test non lasciano server attivi.

### Runtime Python

| Runtime | Directory | Responsabilità |
| --- | --- | --- |
| Upscaler | `.venv` | Real-ESRGAN/RealESRNet, immagini, video e coordinamento dei job remoti. |
| AI Quantizer | `.venv-ai-quantizer` | Quantizzazione, allineamento, restauro e mastering. |
| Song Player | `.venv-song-player` | Analisi audio/video e sincronizzazione dedicata. |
| Audio | `.venv-audio-tts` | Whisper, elaborazione vocale e servizi audio. |

Tutti gli ambienti usano Python 3.11 e sono esclusi da Git. I processi locali sono gestiti dall’app e vengono avviati per l’area che li richiede, evitando di occupare risorse durante l’intera sessione.

## Flusso di lavoro

Il percorso cambia in base all’area, ma la struttura generale resta coerente:

1. **Scegli l’area e la modalità.** Il pannello sinistro contiene sorgenti, strumenti e impostazioni raggruppate.
2. **Importa i file.** Gli originali non vengono modificati; il progetto conserva riferimenti e metadati.
3. **Analizza o prepara.** Beat, spettro, trascrizione, modelli e runtime vengono calcolati solo quando necessari.
4. **Configura e verifica.** Usa preview, Inspector, timeline o canvas della dashboard per controllare il risultato.
5. **Esporta.** Scegli formato, rapporto, risoluzione e frame rate quando disponibili.
6. **Controlla il file finale.** Le pipeline offline verificano frame, durata, geometria e audio prima della consegna.

## Dati, privacy e persistenza

MLSM Studio segue un modello **local-first**, non “offline a ogni costo”.

### Cosa resta locale

- progetti, preferenze e cronologia delle attività;
- dashboard Reports e relativi dataset;
- database Memory e percorsi dei file catalogati;
- coda, configurazione e statistiche AutoPost;
- virtual environment, modelli locali, cache e file temporanei;
- credenziali salvate tramite i meccanismi previsti dall’app.

### Quando vengono usati servizi esterni

- download iniziale di dipendenze e modelli;
- endpoint Gradio/Colab scelti nell’Upscaler;
- provider LLM configurati esplicitamente;
- pubblicazione e verifica verso blog WordPress;
- tile OpenStreetMap nelle mappe Reports;
- anteprime o embed di servizi media quando previsti.

Le directory runtime e i dati utente sono ignorati da Git. Non aggiungere manualmente modelli, DLL proprietarie, cache, credenziali, export o database applicativi al repository.

Memory non duplica i file originali: conserva metadati, embedding e percorso assoluto. Se un originale viene spostato o eliminato, il relativo riferimento deve essere aggiornato o rimosso.

## Architettura

```text
MLSM Studio
├── apps/desktop/             React, Vite, Tauri e workspace applicativi
│   ├── src/                  UI, stato, servizi, editor e modalità
│   └── src-tauri/            Shell desktop, comandi nativi e bundle
├── packages/                 Schemi e librerie TypeScript condivise
├── tools/                    Runtime Python/Node e utility operative
├── scripts/
│   ├── macos/                Installazione, avvio e packaging macOS
│   └── windows/              Installazione, avvio e packaging Windows
├── docs/                     Manuali, architettura e note tecniche
├── tests/                    Test di integrazione trasversali
└── assets/, img/, mixamo/    Risorse grafiche e modelli dell’app
```

### Processi principali

| Processo | Ruolo |
| --- | --- |
| React/Vite | Interfaccia, stato, preview, timeline, dashboard e modelli web locali. |
| Tauri | Dialog nativi, filesystem, percorsi applicativi e distribuzione desktop. |
| Servizi Python | Inferenza e pipeline che richiedono librerie native o modelli dedicati. |
| FFmpeg/Rubber Band | Decodifica, encoding, mux, trasformazioni temporali e audio. |
| Worker | Analisi intensive senza bloccare l’interfaccia. |

Zustand separa stato progetto, audio, analisi, scena, export e playback. I media binari restano fuori dal JSON di progetto; il documento conserva impostazioni, timeline, metadati e riferimenti ricollegabili.

## Sviluppo e test

### Avvio rapido

```bash
npm ci --include=dev
npm run dev
```

### Comandi principali

| Comando | Scopo |
| --- | --- |
| `npm run dev` | Avvia l’app in sviluppo e i servizi gestiti richiesti. |
| `npm run build` | Crea la build web senza lasciare server attivi. |
| `npm run typecheck` | Esegue il controllo TypeScript del workspace. |
| `npm run lint` | Esegue ESLint con zero warning ammessi. |
| `npm test` | Esegue la suite Vitest. |
| `npm run test:coverage` | Esegue i test con copertura. |
| `npm run install:verify` | Verifica l’installazione locale. |
| `npm run setup:runtimes` | Prepara tutti e quattro i runtime Python. |
| `npm run rife:verify` | Verifica artifact, runtime e mini inferenza RIFE reale. |

Per preparare o diagnosticare un solo servizio:

```bash
npm run upscaler:setup
npm run upscaler:server
npm run ai-quantizer:setup
npm run ai-quantizer:server
npm run song-player:setup
npm run song-player:worker
npm run audio-tts:setup
```

### Gate consigliati prima di una release

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run install:verify
```

I warning relativi alla dimensione dei bundle Three.js o AI devono essere valutati, ma non sostituiscono l’esito dei test.

### Rigenerare gli screenshot

Dopo una build aggiornata:

```bash
npm run build
node tools/capture_documentation_screenshots.mjs
```

Lo script usa Chrome headless sul build statico, salva le immagini in `docs/screenshots/` e chiude il processo al termine. Non avvia un server permanente.

## Packaging desktop

Le build usano esplicitamente il logo originale MLSM: ICNS Retina per macOS, ICO multirisoluzione per Windows e PNG RGBA. Anche installer e disinstaller NSIS hanno il logo; gli script verificano gli asset prima della compilazione. Formati e configurazione seguono [Tauri App Icons](https://v2.tauri.app/develop/icons/).

Install e launch generano un avviatore grafico con lo stesso logo: `scripts/macos/MLSM Studio.app` su Mac e `scripts/windows/MLSM Studio.lnk` su Windows. Doppio clic per avviare lo script originale nel terminale e mantenere visibili i log. Per crearli o aggiornarli senza avviare servizi, esegui `node tools/create_branded_launchers.cjs` dalla root del progetto. Gli script `.sh`/`.bat` rimangono disponibili e un errore nella creazione del launcher non ne impedisce l’uso.

Gli avviatori sono locali e ignorati da Git perché contengono percorsi della macchina. Non vengono creati collegamenti sul Desktop automaticamente; puoi copiarvi l’avviatore generato. Se sposti il repository, rigeneralo. La procedura non sovrascrive app o collegamenti omonimi non creati da MLSM e non richiede nuove dipendenze npm. L’avviatore di sviluppo non sostituisce il pacchetto desktop installabile.

### macOS

```bash
npm run package:mac
bash scripts/macos/build.sh --check
```

### Windows

```bat
npm run package:windows
scripts\windows\build.bat --check
```

Gli artefatti vengono creati in:

```text
apps/desktop/src-tauri/target/release/bundle/
```

La distribuzione pubblica richiede firma Apple Developer o Authenticode. Un pacchetto non firmato può essere compilato e testato, ma il sistema operativo può mostrare un avviso di sicurezza.

## Risoluzione dei problemi

| Problema | Controllo consigliato |
| --- | --- |
| L’installazione termina prima del messaggio “pronto” | Riesegui lo script della piattaforma e poi `npm run install:verify`; non ignorare il primo comando fallito. |
| Windows non trova `rubberband` | Usa l’installer MLSM: installa MSYS2/Rubber Band e registra `C:\msys64\ucrt64\bin` senza richiedere `C:\Tools`. |
| Un ambiente usa la versione Python sbagliata | Riesegui l’installer o `npm run setup:runtimes`; gli ambienti non Python 3.11 vengono rigenerati. |
| Il backend AI non risponde | Esci dall’area e rientra, quindi controlla lo stato mostrato dalla UI e `npm run install:verify`. Avvia il servizio manuale solo per diagnosi. |
| CUDA segnala DLL mancanti su Windows | Seleziona il fallback CPU compatibile oppure completa il runtime NVIDIA; l’app non deve forzare `float16` su hardware non supportato. |
| MLX-DLSS non è configurabile | Verifica Apple Silicon, Xcode/Metal e il modello `nvngx_dlssnr.dll` o `.dlssmodel` autorizzato. Il modello non è incluso nel repository. |
| Un export video occupa molto spazio | Libera spazio temporaneo; i workflow offline possono conservare frame o checkpoint finché il risultato non è verificato. |
| Le mappe di un report HTML sono vuote | L’HTML esportato richiede accesso a Leaflet e ai tile OpenStreetMap. |
| Una dashboard non appare su un altro computer | Le dashboard sono locali: esporta il file `.mlsm-report.json` e importalo sull’altra installazione. |

Per dettagli sui tool di piattaforma consulta [Script di installazione e build](scripts/README.md).

## Documentazione tecnica

- [Indice della documentazione](docs/index.md)
- [Manuale utente](docs/user-guide.md)
- [Sound Animation](docs/sound-animation.md)
- [Photo & Video Studio](docs/photo-video-studio.md)
- [Video Editor](docs/video-editor.md)
- [Music · AI Quantizer](docs/music.md)
- [Memory](docs/memory.md)
- [Export offline](docs/export.md)
- [Analisi audio](docs/audio-analysis.md)
- [Modelli AI locali](docs/local-models.md)
- [Formato progetto](docs/project-format.md)
- [Installazione e sviluppo](docs/development.md)
- [Script macOS e Windows](scripts/README.md)
- [Architettura](docs/architecture.md)

## My Lonely Soul Music

- [Sito ufficiale](https://www.mylonelysoulmusic.com/) · [Lonely’s Journal](https://www.mylonelysoulmusic.com/journal/)
- [YouTube](https://www.youtube.com/@MyLonelySoulMusic) · [Spotify](https://open.spotify.com/intl-it/artist/46IsvOJtw1vXE6nFqHxz3R) · [Apple Music](https://music.apple.com/it/artist/my-lonely-soul-music/6792151463)
- [TikTok](https://www.tiktok.com/@mylonelysoulmusic) · [Instagram](https://www.instagram.com/mylonelysoulmusic/) · [Email](mailto:mylonelysoulmusic@gmail.com)

---

**MLSM Studio** · My Lonely Soul Music Studio

### Video Format Builder

Dalla home apri **Video Format Builder**: la schermata iniziale mostra tutti i format.
Crea un format (per esempio “Gaming reaction”) o aprine uno per vedere i suoi montaggi.
**Crea nuovo** apre un editor senza clip occasionali, conservando video standard e relativi
tagli, scene, regole di ridimensionamento, transizioni globali e logo. **Salva format e bozza**
salva il montaggio separatamente e aggiorna il modello per i nuovi video.
Puoi riaprire o eliminare ogni montaggio dall'elenco; la cancellazione non rimuove la galleria
standard né i file MP4 già esportati. I contenuti presenti nel vecchio editor sono migrati
automaticamente in **Montaggio precedente**. Il pulsante **Video del format** torna all'elenco
salvando il lavoro corrente.
La galleria superiore contiene i **video standard**: carica una reazione, scegli inizio e fine,
dalle un nome e una descrizione e salvala. Il taglio è non distruttivo: il montaggio usa solo
l'intervallo scelto. La ricerca per nome e la ricerca semantica usano il database Memory condiviso,
in una categoria separata per format; non analizzano automaticamente il contenuto visivo.

**Elimina video standard** rimuove una reazione dalla galleria e dalla ricerca; le clip che la
usavano conservano il taglio e richiedono una nuova reazione tramite **+**. **Elimina clip**
rimuove un video occasionale dalla griglia. Entrambi chiedono conferma e salvano subito la
modifica, senza cancellare il file originale sul disco.

In alto a destra, **Esporta video** apre l'esportazione diretta MP4 della riga selezionata,
con possibilità di scegliere un'altra riga. La finestra legge risoluzione e FPS medi dei soli
video utilizzati (clip nuove e reaction), evidenzia i massimi e preseleziona risoluzione e FPS
consigliati. La risoluzione viene adattata al rapporto del format; puoi scegliere altri valori,
inclusi FPS frazionari. Se alcuni metadati non sono leggibili viene indicato il fallback.
L'esportazione include audio, tagli, transizioni, fermo immagine e logo, con avanzamento e
annullamento. Le clip senza reaction vengono esportate normalmente; senza un taglio finale esplicito si usa la durata completa, come nell’anteprima.

Nella sidebar destra, **Logo del format → Carica logo** accetta PNG, WebP e JPEG.
Puoi scegliere una delle nove posizioni rapide e regolare dimensione e coordinate.
Il logo mantiene le proporzioni, resta dentro l'inquadratura e compare sopra video e fermo
immagine per tutta la durata di ogni riga, anche nell'esportazione. PNG e WebP mantengono
la trasparenza. **Salva format e bozza** conserva il file e il posizionamento; puoi sostituirlo
senza perdere le regolazioni oppure rimuoverlo con **Rimuovi logo**.

Le **transizioni** si aggiungono con il pulsante **+ Transizione** tra clip e reazione o tra
due colonne della stessa riga. Nella sidebar destra, **Transizioni per tutte le clip** permette
di scegliere uno dei dieci stili oppure **Casuale automatico**. I pulsanti a sinistra mostrano
subito le scelte: cliccandoli puoi modificare tipo, durata e intensità del singolo passaggio,
oppure rimuoverlo. La durata iniziale è 1 secondo, ridotta automaticamente sulle clip brevi;
i tagli e la durata totale del montaggio restano invariati. Una nuova scelta globale sostituisce
le personalizzazioni locali. La combinazione casuale resta stabile e si salva con il format.
Le transizioni coinvolgono l'intera scena (video, sfondo e fermo immagine), nell'anteprima e
nell'esportazione, con dissolvenze al nero/bianco/rosa, sfocatura, zoom, scorrimenti e chiusure.

La griglia **Video nuovi** organizza il lavoro per righe e colonne:
- **Carica video su nuove righe** importa più clip insieme, ciascuna come video finale separato.
- Ogni clip ha **Inizio**, **Fine** e **Applica taglio**, più un **+ Reazione** accanto che apre le
  reazioni salvate e le assegna a quella clip. I campi consentono anche valori temporaneamente vuoti.
- **Aggiungi colonna** carica altre clip in coda alla stessa riga: clip + reazione, poi clip +
  reazione, senza interruzioni. Tre colonne producono un unico video con tre sequenze consecutive.
- La maniglia **⠿**, il selettore **Ordine del blocco** e le frecce riordinano i blocchi
  completi (video nuovo + reazione) dentro la riga. I tagli interni e la reazione associata
  restano invariati; il selettore **Riga di…** sposta una clip in un altro video
  o in una nuova riga separata.

La scrivania di montaggio ha la galleria standard in alto a sinistra e le clip nuove sotto,
l’**Anteprima video completo** al centro e le opzioni in una sidebar a destra. Ogni pannello
scorre indipendentemente. L’anteprima riproduce
la sequenza della riga selezionata, inclusi tagli, reazioni, sfondo e fermo immagine.
L’editor della clip è collassabile: puoi tenerne aperto al massimo uno, oppure chiuderli tutti.
Le modifiche valide a inizio e fine si vedono subito nell’anteprima; **Applica taglio** le salva
immediatamente e mostra intervallo e durata. Il Play del monitor rispetta entrambi i limiti.

Clicca una clip per aprirla nel monitor: puoi scorrere, segnare **Inizia qui** / **Finisci qui**,
applicare il taglio e riprodurre solo l'intervallo selezionato. **Ferma qui** imposta rapidamente
la fine. Il fermo immagine viene estratto in quel punto e sovrapposto alla reazione secondo
posizione e dimensioni salvate nel format. Il passaggio automatico alla clip successiva mantiene
la reazione scelta per lavorare in serie.

Scegli il formato finale 9:16 o 16:9. Nelle **regole per proporzione** imposta separatamente
l'adattamento e il ridimensionamento dei video nuovi 16:9, 9:16, quadrati o con altre proporzioni.
Le regole valgono anche per i caricamenti futuri. “Mostra tutto” mantiene l'intero video con bande;
“Riempi” ritaglia. Lo sfondo riprende in sincronia la scena della clip, ingrandita a tutto schermo
e sfocata in quattro intensità. I colori originali sono rimappati sulla palette Lonely
(nero, rosa, bianco), sulle sue combinazioni o su uno, due o tre colori personalizzati.
Le regole non modificano lo zoom delle reazioni standard. Sfumature e ridimensionamento vengono
trasferiti nel montaggio finale, oltre a comparire nell'anteprima.

**Salva format e bozza** conserva impostazioni, galleria e file in IndexedDB sul dispositivo.
L'importazione, “Ferma qui” e l'uscita tramite “Aree” salvano anche la bozza; salva le altre
modifiche prima di chiudere l'app. **Crea questa riga →** apre nel Video Editor solo la sequenza di quella riga,
con tutte le colonne nell’ordine mostrato. Ogni colonna deve avere un taglio e una reazione. Qui puoi rifinire ed
esportare con audio. Il fermo immagine viene estratto nel punto scelto della sorgente.
I dati locali non sono sincronizzati fra dispositivi; la cancellazione dei dati dell’app/browser
rimuove anche i format e i media salvati.

In **Audio → Transcribe**, i file oltre due ore vengono trascritti automaticamente in blocchi
sequenziali da 20 minuti, con due secondi di contesto ai bordi. Whisper viene caricato una volta;
FFmpeg prepara solo il blocco corrente in mono a 16 kHz. Parole e frasi vengono ricomposte in
un’unica trascrizione con gli offset temporali originali, evitando la duplicazione del contesto.
Per una selezione parziale i timestamp restano relativi alla selezione, come nelle altre funzioni
Whisper. Restano i limiti di dimensione del file (1 GiB desktop, 512 MiB browser) e delle altre analisi audio;
il limite di durata di due ore è rimosso esclusivamente per la trascrizione.
