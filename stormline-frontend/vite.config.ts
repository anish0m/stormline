import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// https://vite.dev/config/  ·  https://vitest.dev/config/
export default defineConfig(({ command, mode }) => {
  // A production build without the API URL would quietly call localhost from the hosted site
  if (
    command === "build" &&
    mode === "production" &&
    !loadEnv(mode, process.cwd()).VITE_API_BASE_URL
  ) {
    throw new Error(
      "VITE_API_BASE_URL must be set for a production build (e.g. https://<api>/api)",
    );
  }
  return {
    plugins: [react()],
    server: {
      host: true, // listen on 0.0.0.0 so the Docker container is reachable
      port: 5173,
      strictPort: true,
    },
    test: {
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      css: true,
      restoreMocks: true,
    },
  };
});
