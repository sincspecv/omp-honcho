import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const mock = (name: string) => fileURLToPath(new URL(`./tests/mocks/${name}.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // The omp host barrel and the clipboard subpath evaluate Bun-only native modules at import
      // time; mock them for Node/vitest. Exact matches so lighter subpaths (legacy-typebox) stay real.
      { find: /^@oh-my-pi\/pi-coding-agent$/, replacement: mock("pi-coding-agent") },
      {
        find: /^@oh-my-pi\/pi-coding-agent\/utils\/clipboard$/,
        replacement: mock("clipboard"),
      },
    ],
  },
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    include: ["tests/**/*.test.ts"],
    // These exercise the ported render/TUI/session surface, which depends on the Bun-native omp
    // host: `@oh-my-pi/pi-tui/text/width` loads `@oh-my-pi/pi-natives` (a Bun-compiled addon whose
    // loader reads `import.meta.dir`), and the login/config views drive omp's decoded-KeyEvent input
    // model. The integration suite drives pi's `AgentSession` harness, which omp does not expose.
    // They run in the omp (Bun) environment — see PORTING.md — not under Node/vitest.
    exclude: [
      "**/node_modules/**",
      "tests/renderers.test.ts",
      "tests/tools.test.ts",
      "tests/login.test.ts",
      "tests/login-flow.test.ts",
      "tests/config-overlay.test.ts",
      "tests/integration/**",
    ],
  },
});
