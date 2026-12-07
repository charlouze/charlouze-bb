import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// L'alias `@/` du tsconfig, pour les tests qui rendent l'app.
export default defineConfig({ resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } } });
