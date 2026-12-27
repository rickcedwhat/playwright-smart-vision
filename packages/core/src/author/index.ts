export type { ObservationInput, ObservationReport, Observation } from './observations.js';
export { detectScreen, detectBoxes, annotateBoxes, writeBoxes, groupBoxClusters } from './detect.js';
export type { DetectScreenResult, BoxesFile } from './detect.js';

export { applyScreen, applyStagedScreen, validateScreenAuthoring } from './apply.js';
export type { FirstPass, FirstPassElement, FirstPassPart, FirstPassSection, ApplyScreenResult, AppliedElement, AppliedSection, ApplyScreenOptions, AuthoringRect, AuthoringVariants, AuthoringReady } from './apply.js';

export { patchElementOptions, patchPartOptions } from './options.js';
export type { ElementOptionsPatch } from './options.js';

export { writeScreenCatalog, readScreenCatalog, screenCatalogSource, screenCatalogPath, screenCatalogKey } from './catalog.js';
export type { ScreenCatalog } from './catalog.js';

export { showAnnotated } from './show.js';

export { kebab, unionRects, insetRect } from './geometry.js';
export type { DetectedBox, BoxCluster } from './geometry.js';

export type { DetectedLabel } from './labels.js';

export { identifyScreen } from './identify.js';
export type { ScreenIdentification, ScreenTargetEvidence } from './identify.js';

export { probeElement } from './probe.js';
export type { ElementProbe, ElementProbeMatch } from './probe.js';

export { inspectLibrary } from './inspect.js';
export type { LibraryInspection, LibraryScreen, LibraryElement, LibraryAppearance } from './inspect.js';

export { compareScreen } from './compare.js';
export type { ScreenVisualComparison, ScreenComparisonTarget } from './compare.js';

export { validateRead } from './validate-read.js';
export type { ValidateReadOptions, ReadValidation, FieldReadEvidence } from './validate-read.js';

export { saveScreenCapture, captureDirectory } from './captures.js';
export type { CaptureOptions } from './captures.js';

export { suggestElements, type ElementSuggestion } from './suggest.js';
export { ReadGeometryError, type ReadGeometry } from '../read-geometry.js';

export { discoverTemplates, type DiscoveredElement } from './discover.js';
export { validateScreenTemplates, type TemplateIssue } from './validate-templates.js';
export { validateScreen, type ValidateScreenOptions, type ScreenValidation, type TargetValidation } from './validate-screen.js';
