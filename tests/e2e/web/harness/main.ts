import type { HarnessSeed } from './HarnessSeed';

// The desktop app freezes this prototype before any of its code runs.
Object.freeze(Object.prototype);

const NOTHING_SEEDED: HarnessSeed = { textByPath: {}, startupPaths: [] };
const { startHarnessApp } = await import('./startHarnessApp');
await startHarnessApp(window.mdxHarnessSeed ?? NOTHING_SEEDED);
