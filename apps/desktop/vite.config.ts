/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import process from "node:process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

const host = process.env.TAURI_DEV_HOST;

// The one version source; tauri.conf.json reads the same file.
const pkg = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8")) as { version: string };

// Compile-time date compared against a licence's updatesUntil.
const buildDate = new Date().toISOString().slice(0, 10);

// The Tauri CLI sets TAURI_ENV_PLATFORM for tauri dev and tauri build. The demo never ships in either.
if (process.env.VITE_TALOS_DEMO === "1" && process.env.TAURI_ENV_PLATFORM !== undefined) {
  throw new Error("VITE_TALOS_DEMO=1 is for the browser-only demo. Unset it before tauri dev or tauri build.");
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react()],

  define: {
    __BUILD_DATE__: JSON.stringify(buildDate),
    __APP_VERSION__: JSON.stringify(pkg.version),
  },

  // Two pages: the main window and the 320 px watch window.
  build: {
    rolldownOptions: {
      input: { main: resolve(here, "index.html"), watch: resolve(here, "watch.html") },
    },
  },

  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    globals: false,
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
