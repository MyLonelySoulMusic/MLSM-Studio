# 3D Model

Avvia MLSM Studio con `npm run dev` e apri `http://localhost:1420`, oppure apri l’app nativa. Entra in **3D Model** e controlla **Engines**. Il server web locale usa gli stessi motori installati e la stessa libreria dell’app nativa. Il browser avvia il download al termine dell’export. Il link resta accanto a **Esporta**. Installa il motore desiderato e attendi **Pronto offline**. In **Genera**, scegli un PNG, JPG o WebP in **Front View** e parti da **Preview**. Puoi trascinare o sostituire ciascuna vista separatamente. **My 3D Models** apre i GLB della libreria e conserva riferimenti, parametri e versioni.

| Motore | Download | Generazione |
| --- | --- | --- |
| TripoSR MLX | Pesi pubblici e installazione senza account. Circa 1,85 GB di download dei modelli, più spazio per conversione ed ambiente. | Una vista. MLX su Metal. Estrazione geometrica, UV e finitura su CPU. Colori per vertice o texture di colore base incorporata. |
| TRELLIS.2 MLX | Autorizzazione DINOv3 e token Hugging Face di lettura nel Portachiavi. Circa 13,8 GB di modelli. | Single Image usa la vista frontale. Multi-Image sperimentale combina da due a quattro riferimenti a 512 senza imporre gli azimut. Usa lo stesso runtime, con INT4 come impostazione iniziale. Entrambe le modalità offrono bake PBR e checkpoint riutilizzabili. |
| TRELLIS.2 Multi-View Experimental | Autorizzazioni DINOv3 e RMBG-2.0. Il setup upstream richiede macOS 27, 24 GB di memoria unificata e il Metal Toolchain di Xcode. | Da due a quattro viste su una traiettoria condivisa con PyTorch/MPS in modalità strict. Usa 512 o 1024 senza cascade. Sul M2 Pro di test con 16 GB è disabilitato. |

L’azimut sperimentale segue la convenzione del sorgente upstream, che chiama front-right la camera a +45°. Front corrisponde a +X/0°, Back a −X/180°, Left a −Y/270° e Right a +Y/90° nelle coordinate TRELLIS Z-up. Il GLB usa coordinate Y-up.

## Anteprima ed export

- Usa rotazione, zoom e pan nella preview. **Confronta** mostra il riferimento originale e imposta l’angolo corrispondente.
- Usa **Materiale** per applicare un colore e una finitura uniformi, anche al preset **Statue**. Applica il materiale all’export o salvalo in una nuova versione tramite **Mesh Optimization**.
- **Web / Three.js** imposta 10.000 triangoli e texture fino a 512 px. Il target è indicativo e il conteggio effettivo compare dopo l’ottimizzazione. **Rebake from checkpoint** usa mesh grezza e attributi texture salvati da TRELLIS.2.
- GLB, glTF con dati incorporati, OBJ raccolto con MTL e texture in ZIP, STL e PLY sono esportati localmente. FBX e il percorso opzionale di ottimizzazione avanzata richiedono Blender CLI. L’export STL non certifica la stampabilità.
- Draco, Meshopt e KTX2 non sono implementati.

## Installazione e licenze

Usa [uv](https://docs.astral.sh/uv/getting-started/installation/) e Git. L’app crea ambienti Python isolati e salva dati, artefatti e cache nella sua directory locale `three-d`. **Repair** riesegue i controlli e le verifiche degli hash. **Update** applica il commit compatibile previsto dalla versione di MLSM Studio. **Remove** elimina solo il motore selezionato e la sua cache.

Il bundle contiene l’integrazione MLSM Studio. L’installer scarica a parte sorgenti, dipendenze e pesi con le rispettive licenze. [TRELLIS.2](https://github.com/microsoft/TRELLIS.2/blob/main/LICENSE) e [trellis2mlx](https://github.com/lyonsno/trellis2mlx/blob/main/LICENSE) sono MIT. Il porting Multi-View elenca le licenze e le revisioni delle sue dipendenze nelle [Third-party notices](https://github.com/jgranie/trellis.2-mlx/blob/main/THIRD_PARTY_NOTICES.md). [DINOv3](https://huggingface.co/facebook/dinov3-vitl16-pretrain-lvd1689m) e [RMBG-2.0](https://huggingface.co/briaai/RMBG-2.0) impongono termini propri e autorizzazione. Il [checkpoint TripoSR](https://huggingface.co/stabilityai/TripoSR) è MIT. Il [porting TripoSR](https://github.com/sachaarbonel/tripo-mlx#licensing) conserva MIT e Apache-2.0. La rimozione locale dello sfondo usa [rembg](https://github.com/danielgatis/rembg/blob/main/LICENSE.txt) e [U²-Net](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE).

## Collaudo sul Mac M2 Pro da 16 GB

TripoSR MLX è stato installato senza credenziali e ha generato da un PNG reale un GLB con 21.824 triangoli e una texture 512 × 512. La stessa generazione, il caricamento del GLB e il download dell’export sono stati verificati anche tramite il server web Vite. Il worker riporta un picco di 2,02 GB di allocazioni MLX. Il runtime Single Image TRELLIS.2 ha superato la verifica Metal. L’inferenza TRELLIS.2 resta da verificare con un account autorizzato a DINOv3. Il test Multi-View richiede hardware e sistema compatibili.
