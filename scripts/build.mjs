import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.resolve(rootDir, 'dist');

const CONTENT_ENTRIES = [
  { name: 'yt-bridge', input: 'src/adapters/content/yt-bridge.ts', out: 'content/yt-bridge.js' },
  { name: 'yt-controller', input: 'src/adapters/content/yt-controller.ts', out: 'content/yt-controller.js' },
  { name: 'stealth-overlay', input: 'src/adapters/content/stealth-overlay.ts', out: 'content/stealth-overlay.js' },
];

function assertAnonymousIifeBundle(filePath, rollupResult) {
  const outputs = Array.isArray(rollupResult) ? rollupResult : [rollupResult];
  const chunks = outputs.flatMap((res) => ('output' in res ? res.output : []));

  if (chunks.length !== 1) {
    throw new Error(`[Gate 1] Expected exactly 1 output chunk for ${filePath}, got ${chunks.length}`);
  }

  const chunk = chunks[0];
  if (chunk.type !== 'chunk') {
    throw new Error(`[Gate 1] Expected JS chunk for ${filePath}`);
  }
  if (chunk.imports.length > 0 || chunk.dynamicImports.length > 0) {
    throw new Error(
      `[Gate 1] Content script ${filePath} has external imports: ${JSON.stringify({
        imports: chunk.imports,
        dynamicImports: chunk.dynamicImports,
      })}`,
    );
  }
  if (chunk.exports.length > 0) {
    throw new Error(`[Gate 1] Content script ${filePath} leaks exports: ${chunk.exports.join(', ')}`);
  }

  const code = fs.readFileSync(filePath, 'utf8').trim();
  if (!code) {
    throw new Error(`[Gate 1] Empty bundle: ${filePath}`);
  }
  if (/^(?:import|export)\b/m.test(code)) {
    throw new Error(`[Gate 1] Top-level import/export found in ${filePath}`);
  }
  if (/^(?:var|let|const)\s+[A-Za-z_$][\w$]*\s*=/.test(code)) {
    throw new Error(`[Gate 1] Global variable assignment detected at bundle start in ${filePath}`);
  }
  if (!/^(?:\(function\s*\(|\(\s*\(\)\s*=>)/.test(code) || !/\)\(\)\s*;?$/.test(code)) {
    throw new Error(`[Gate 1] Bundle ${filePath} is not wrapped in an anonymous IIFE`);
  }
}

async function runBuild() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.mkdirSync(distDir, { recursive: true });

  // 1. Build each content script as an isolated, anonymous IIFE
  for (const entry of CONTENT_ENTRIES) {
    const result = await build({
      configFile: false,
      root: rootDir,
      logLevel: 'warn',
      esbuild: {
        target: 'es2022',
      },
      build: {
        target: 'es2022',
        outDir: distDir,
        emptyOutDir: false,
        sourcemap: false,
        minify: 'esbuild',
        rollupOptions: {
          input: path.resolve(rootDir, entry.input),
          output: {
            format: 'iife',
            inlineDynamicImports: true,
            entryFileNames: entry.out,
          },
        },
      },
    });

    assertAnonymousIifeBundle(path.resolve(distDir, entry.out), result);
  }

  // 2. Build Service Worker as single-file ESM
  const swResult = await build({
    configFile: false,
    root: rootDir,
    logLevel: 'warn',
    esbuild: {
      target: 'es2022',
    },
    build: {
      target: 'es2022',
      outDir: distDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        input: path.resolve(rootDir, 'src/adapters/background/service-worker.ts'),
        output: {
          format: 'es',
          inlineDynamicImports: true,
          entryFileNames: 'background/service-worker.js',
        },
      },
    },
  });

  const swOutputs = Array.isArray(swResult) ? swResult : [swResult];
  const swChunks = swOutputs.flatMap((res) => ('output' in res ? res.output : []));
  if (swChunks.length !== 1) {
    throw new Error(`[Gate 1] Service worker should emit 1 file, got ${swChunks.length}`);
  }

  // 3. Build Popup UI
  await build({
    configFile: false,
    root: path.resolve(rootDir, 'src/adapters/popup'),
    base: './',
    logLevel: 'warn',
    build: {
      outDir: path.resolve(distDir, 'popup'),
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        input: path.resolve(rootDir, 'src/adapters/popup/popup.html'),
      },
    },
  });

  // 4. Copy manifest.json and assets
  fs.copyFileSync(path.resolve(rootDir, 'manifest.json'), path.resolve(distDir, 'manifest.json'));
  const assetsSrc = path.resolve(rootDir, 'assets');
  if (fs.existsSync(assetsSrc)) {
    fs.cpSync(assetsSrc, path.resolve(distDir, 'assets'), { recursive: true });
  }

  console.log('[FocusFlow Build] Gate 1 assertions passed. Output ready in dist/');
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
