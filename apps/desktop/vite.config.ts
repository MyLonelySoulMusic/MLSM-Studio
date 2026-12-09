import { defineConfig } from "vite";
import { localThreeDService } from "./vite-three-d-service";
import react from "@vitejs/plugin-react";
import { persistentModelCache } from "./vite-model-cache";
import { localPyTorchService } from "./vite-pytorch-service";
import { localAiQuantizerService } from "./vite-ai-quantizer-service";
import { localMemoryService } from "./vite-memory-service";
import { localSongPlayerVocalsService } from "./vite-song-player-vocals-service";
import { localAudioToolsService } from "./vite-audio-tools-service";
import { studioSettingsService } from "./vite-settings-service";
import { localAutoPostService } from "./vite-autopost-service";
import { localReportsService } from "./vite-reports-service";
import { studioRestoreService } from "./vite-restore-service";
import { postItFaviconService } from "./vite-postit-favicon";
import { localStreamerWhisperService } from "./vite-streamer-whisper";
import { localYoutubePlaylistService } from "./vite-youtube-playlist-service";

export default defineConfig({
  plugins: [localThreeDService(), studioRestoreService(), postItFaviconService(), localReportsService(), localAutoPostService(), studioSettingsService(), localMemoryService(), localPyTorchService(), localAiQuantizerService(), localSongPlayerVocalsService(), localYoutubePlaylistService(), localAudioToolsService(), localStreamerWhisperService(), persistentModelCache(), react()], clearScreen: false,
  build: { rollupOptions: { output: { manualChunks: { three: ["three"] } } }, chunkSizeWarningLimit: 700 },
  server: { port: 1420, strictPort: true, proxy: { "/__mlsm/upscaler-api": { target: "http://127.0.0.1:8765", changeOrigin: true, rewrite: (path) => path.replace(/^\/__mlsm\/upscaler-api/, "") }, "/autopost/api": { target: "http://127.0.0.1:1430", changeOrigin: true, rewrite: (path) => path.replace(/^\/autopost/, "") }, "/music/ai-quantizer/api": { target: "http://127.0.0.1:4173", changeOrigin: true, rewrite: (path) => path.replace(/^\/music\/ai-quantizer/, "") } } },
  envPrefix: ["VITE_", "TAURI_ENV_"]
});
