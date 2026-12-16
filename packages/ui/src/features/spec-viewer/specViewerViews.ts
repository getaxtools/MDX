import { LazyModule } from '../lazy-panels/LazyModule';

/** The Spec viewer's section and pages, loaded once a window shows a Spec workspace. */
export const specViewerViews = {
  projectsSection: new LazyModule(() =>
    import('./SpecProjectsSection.svelte').then((module) => module.default),
  ),
  dashboard: new LazyModule(() => import('./SpecDashboard.svelte').then((module) => module.default)),
  changePage: new LazyModule(() => import('./SpecChangePage.svelte').then((module) => module.default)),
  featurePage: new LazyModule(() => import('./SpecFeaturePage.svelte').then((module) => module.default)),
  previewPage: new LazyModule(() => import('./SpecPreviewPage.svelte').then((module) => module.default)),
};
