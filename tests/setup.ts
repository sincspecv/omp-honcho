// The omp host packages (@oh-my-pi/*) are Bun-first: `pi-utils/env.ts` reads `Bun.env` at module
// load. In production the extension runs inside the Bun-compiled omp binary, so this is present.
// Under vitest (Node) we shim the few Bun globals the host touches at import time so the barrel
// and its re-exports (VERSION, etc.) load. Tests never exercise Bun.file/spawn at module scope.
const bunGlobal = globalThis as { Bun?: unknown };
if (bunGlobal.Bun === undefined) {
  bunGlobal.Bun = {
    env: process.env,
    version: "1.3.13",
    platform: { os: process.platform, arch: process.arch },
  };
}
