export type { OcrLocator, OcrLocatorSession, OcrLocateRequest } from './ocr-locator.js';
export type { OcrReader, OcrReaderSession, OcrReadRequest } from './ocr-reader.js';
export { AmbiguousPlacementError } from './types.js';
export { saveScreen } from './configure.js';
export { addScreenHandler, removeScreenHandler } from './screen-handler.js';
export type { ScreenHandlerOptions } from './screen-handler.js';
export {
  bindOcrScreen,
  createFixture,
  createOcrExtractor,
  ensureOcrRuntime,
  init,
  release,
  releaseOcrScreen,
  screen,
} from './screen.js';
export type { BindOcrScreenOptions, ScreenFixture, ScreenFixtures, VisionFixture } from './screen.js';
export { UNHOVER_POINT, unhoverBeforeCapture } from './unhover.js';

export { defineScreen, screenAssetsDir } from './screen-config.js';
export type { ScreenConfig } from './screen-config.js';

export { defineTypedScreen, TypedScreenResult } from './typed-screen.js';
export type { TypedScreenConfig } from './typed-screen.js';

export { ScreenResult } from './screen-result.js';
export type { LandmarkTextLookup, ScopedTextLookup } from './screen-result.js';
export type { VisualTableDefinition } from './table/vision.js';
export { ScreenElement, NegatedScreenElement } from './element.js';
export type { ElementColor, HaveColorsOptions } from './element-colors.js';
export type { HaveTextOptions, HaveVariantOptions, MatchOptions, WaitForOptions } from './element.js';
export { TextElement, findAllMatches } from './text-element.js';
export type { TextQuery, TextElementOptions, TextLookupOptions, TextMatch, WordBox } from './text-element.js';

export { ElementType } from './field-extractor.js';
export type { AppearanceCandidate, AppearanceEvidence } from './template-evidence.js';
export type { CheckboxStates, CheckboxEvidence } from './checkbox-states.js';
export type { ElementConfig, ElementResult, ScreenComparison } from './field-extractor.js';

export type {
  ElementVariant,
  CustomMatcherContext,
  CustomMatcherResult,
  CustomMatcherFunction,
} from './types.js';

export { ocrTextMatches, charsetToWhitelist } from './utils/ocr.js';
export type { Charset, FieldRead, OcrSource, OcrOverflow, OcrSwaps } from './utils/ocr.js';
export { Strategies } from './screen.js';
export type { OcrStrategy, ClickStrategy, FillStrategy, HoverStrategy, DblClickStrategy, CaptureStrategy, InitStrategies, ActionStrategies } from './screen.js';
export type { SelectOptionStrategy, SelectOptionContext } from './strategies.js';
export { presets, mergeInitOptions } from './presets.js';
export { createScreen } from './screen-api.js';
export type { TypedResult } from './screen-api.js';
export { ReadGeometryError, type ReadGeometry } from './read-geometry.js';
