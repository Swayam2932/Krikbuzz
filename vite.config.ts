import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const api = `http://localhost:${process.env.PORT ?? 3000}`;

export default defineConfig({
  root: "web",
  plugins: [react()],
  build: { outDir: "../dist/public", emptyOutDir: true },
  server: {
    port: 5173,
    proxy: { "/api": api, "/ws": { target: api, ws: true } },
  },
  test: { root: ".", include: ["test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
});
