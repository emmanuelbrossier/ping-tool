import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  root: resolve(__dirname, "desktop"),
  publicDir: resolve(__dirname, "public"),
  envDir: __dirname,
  plugins: [react(), tailwindcss()],
  define: {
    "import.meta.env.VITE_DESKTOP": JSON.stringify("1"),
  },
  resolve: {
    alias: [
      { find: "@/lib/use-probes", replacement: resolve(__dirname, "src/lib/use-probes.desktop.ts") },
      { find: "@", replacement: resolve(__dirname, "src") },
    ],
  },
  build: {
    outDir: resolve(__dirname, "desktop/renderer"),
    emptyOutDir: true,
  },
});
