import { defineConfig } from "@playwright/test";
import fs from "node:fs";

const chromePath = process.env.E2E_CHROME_PATH ?? "/usr/bin/google-chrome";

export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL: process.env.E2E_URL ?? "http://localhost:5173",
    launchOptions: {
      ...(fs.existsSync(chromePath) ? { executablePath: chromePath } : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    },
  },
});
