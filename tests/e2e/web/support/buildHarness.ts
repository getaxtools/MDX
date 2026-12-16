import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build, preview, type InlineConfig, type Plugin, type PreviewServer } from 'vite';
import type { TestProject } from 'vitest/node';

const REPOSITORY_FOLDER = join(import.meta.dirname, '..', '..', '..', '..');
const HARNESS_FOLDER = join(import.meta.dirname, '..', 'harness');

declare module 'vitest' {
  export interface ProvidedContext {
    harnessUrl: string;
  }
}

interface TauriConfiguration {
  readonly app: { readonly security: { readonly csp: Readonly<Record<string, string>> } };
}

/** Serves the harness under the app's own content security policy. */
function appContentSecurityPolicy(): Plugin {
  const configurationFile = join(REPOSITORY_FOLDER, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json');
  const { app } = JSON.parse(readFileSync(configurationFile, 'utf8')) as TauriConfiguration;
  const policy = Object.entries(app.security.csp)
    // Reports then quote the refused code, which the tests need and the policy's effect ignores.
    .map(
      ([directive, sources]) =>
        `${directive} ${sources}${directive === 'script-src' ? " 'report-sample'" : ''}`,
    )
    .join('; ');
  return {
    name: 'mdx-app-content-security-policy',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

function harnessConfiguration(outputFolder: string): InlineConfig {
  return {
    configFile: false,
    root: HARNESS_FOLDER,
    logLevel: 'error',
    plugins: [svelte({ configFile: false }), appContentSecurityPolicy()],
    resolve: {
      alias: {
        '@xmldom/xmldom': fileURLToPath(
          new URL('../../../../packages/editor/src/formula-paste/xmldomShim.ts', import.meta.url),
        ),
      },
    },
    worker: { format: 'es' },
    build: { target: 'es2022', outDir: outputFolder, emptyOutDir: true, chunkSizeWarningLimit: 4096 },
  };
}

/** The app ships a production build; the test runner would otherwise have Vite make a development one. */
async function buildAsTheAppDoes(configuration: InlineConfig): Promise<void> {
  const runnerEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await build(configuration);
  } finally {
    process.env.NODE_ENV = runnerEnvironment;
  }
}

async function serveHarness(outputFolder: string): Promise<PreviewServer> {
  const configuration = harnessConfiguration(outputFolder);
  await buildAsTheAppDoes(configuration);
  return preview({ ...configuration, preview: { host: '127.0.0.1', port: 0 } });
}

export default async function buildHarness(project: TestProject): Promise<() => Promise<void>> {
  // Outside the repository, so a harness build never sits beside the app's own output.
  const outputFolder = mkdtempSync(join(tmpdir(), 'mdx-web-harness-'));
  const removeOutput = (): void => {
    rmSync(outputFolder, { recursive: true, force: true });
  };
  const server = await serveHarness(outputFolder).catch((error: unknown) => {
    removeOutput();
    throw error;
  });
  const url = server.resolvedUrls?.local[0];
  if (url === undefined) throw new Error('The harness server has no local address');
  project.provide('harnessUrl', url);
  return async () => {
    await server.close();
    removeOutput();
  };
}
