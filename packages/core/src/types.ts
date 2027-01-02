import type { Charset, FieldRead, OcrSource, OcrOverflow, OcrSwaps } from './utils/ocr.js';

/** A transient missing visual anchor; value assertions may retry, never accept stale text. */
export class LiveValueUnavailableError extends Error {
  constructor(message: string, public readonly result?: ElementResult) { super(message); }
}

export class AmbiguousTextError extends Error {}

export class AmbiguousPlacementError extends Error {
  constructor(public readonly target: string, public readonly candidates: { rect: Rect; confidence: number; file: string }[], public readonly similarity?: number, afterClick = false) {
    const context = afterClick ? 'Verification failed after one click.' : 'No action dispatched.';
    super(`Ambiguous placement for "${target}". ${context}${similarity === undefined ? '' : ` Live crop similarity: ${similarity.toFixed(3)}.`} Candidates (screenshot pixels): ${JSON.stringify(candidates)}. Choose a more distinctive landmark.`);
    this.name = 'AmbiguousPlacementError';
  }
}

// Handler failures must escape capture retry loops, including text assertions.
export class ScreenHandlerError extends Error {}

/** Permanent read configuration errors must not be hidden by visibility retries. */
export class ValueReadConfigurationError extends Error {}

/**
 * Types of UI elements that can be extracted
 */
export enum ElementType {
  FIELD = 'field',           // Text input, textarea
  BUTTON = 'button',         // Button, submit button
  CHECKBOX = 'checkbox',     // Checkbox
  RADIO = 'radio',          // Radio button
  LINK = 'link',            // Hyperlink
  ICON = 'icon',            // Icon, status indicator
  LABEL = 'label',          // Text label
  DROPDOWN = 'dropdown',    // Select dropdown
  TAB = 'tab',             // Tab navigation
  TOGGLE = 'toggle',        // Toggle switch
  MESSAGE = 'message',      // Error/success message
  OTHER = 'other',          // Other UI element
}

/**
 * Variant configuration for elements with multiple states
 */
export interface ElementVariant {
  /** Whether this state permits interaction. Omit when unknown. */
  enabled?: boolean;
  /** One or more interchangeable images of this state */
  template: string | readonly string[];
  
  /** Optional: Additional metadata for this variant */
  metadata?: Record<string, any>;
}

/**
 * Context provided to custom matcher functions
 */
export interface CustomMatcherContext {
  /** Region from blank form/screen */
  blankROI: any; // cv.Mat
  
  /** Region from filled form/screen */
  filledROI: any; // cv.Mat
  
  /** Template that was matched to find this location */
  templateROI: any; // cv.Mat
  
  /** Location where element was found */
  location: Rect;
  
  /** Element configuration */
  config: ElementConfig;
  
  /** Utility functions */
  utils: {
    /** Create difference image between two regions */
    createDiffImage: (roi1: any, roi2: any, threshold?: number) => any;

    /** Keep filled pixels that changed vs blank; unchanged pixels become white */
    isolateChangedForOcr: (filled: any, blank: any, threshold?: number) => any;
    
    /** Convert Mat to buffer for OCR */
    matToBuffer: (mat: any) => Buffer;
    
    /** Compare two regions and get pixel difference stats */
    compareRegions: (roi1: any, roi2: any, threshold?: number, minDiffPixels?: number) => {
      different: boolean;
      diffPixelCount: number;
      diffPercentage: number;
    };
  };
}

/**
 * Result from custom matcher function
 */
export interface CustomMatcherResult {
  /** Extracted value */
  value: string;
  
  /** Confidence score (0-1) */
  confidence: number;
  
  /** Whether element is in empty/default state */
  isEmpty: boolean;
  
  /** Optional: Additional metadata */
  metadata?: Record<string, any> | undefined;
}

/**
 * Custom matcher function type
 */
export type CustomMatcherFunction = (
  context: CustomMatcherContext
) => Promise<CustomMatcherResult> | CustomMatcherResult;

/**
 * Configuration for a single UI element to extract
 */
export interface ElementConfig {
  /** Unique identifier for this element */
  name: string;
  
  /** One template path or interchangeable appearances of a single element */
  templatePath?: string | readonly string[] | undefined;

  /** Baseline for an element authored from an alternate screen capture. */
  alternateCapturePath?: string | undefined;
  
  /** Variants of this element (e.g., enabled/disabled button) */
  variants?: Record<string, ElementVariant> | undefined;
  
  /** Optional: Path to section template if element is within a specific section */
  sectionTemplatePath?: string | undefined;
  
  /** Type of UI element */
  type?: ElementType | undefined;
  
  /** 
   * Whether this element is animated/changes frequently
   * Animated elements use looser matching and skip exact pixel comparison
   */
  animated?: boolean | undefined;
  
  /**
   * Custom matcher function for advanced use cases
   * Provides full control over element matching and value extraction
   * Example: Extract progress percentage from progress bar
   */
  customMatcher?: CustomMatcherFunction | undefined;
  
  /** Explicit references for the live checkbox region, independent of appearance names. */
  checkboxStates?: import('./checkbox-states.js').CheckboxStates;

  /** Deprecated: Use type: ElementType.CHECKBOX instead */
  isCheckbox?: boolean | undefined;

  /** Legacy choices for changed-ink OCR. Live OCR returns raw text without snapping. */
  options?: string[] | undefined;

  /** Value box inside the match crop (label stays in the template, OCR reads this). */
  ocrRect?: Rect | undefined;

  /** Match the full field except ocrRect. A placeholder image keeps its inline label and represents an empty value. */
  valueMask?: true | { placeholder: string } | undefined;

  /** OCR preset name, registered charset name or inline character allowlist. */
  charset?: string | Charset | undefined;

  /** Expected glyph → OCR glyphs allowed in its place. */
  swaps?: OcrSwaps | undefined;

  /**
   * Value may clip in the box. `end` = prefix plus up to 2 garbage glyphs at the cut.
   */
  overflow?: OcrOverflow | undefined;

  /** How to read the value. Default `ocr`. `clipboard` is click / select-all / copy. */
  read?: FieldRead | undefined;
  /** Read the full current value region (including unchanged defaults). Default: changes. */
  ocrSource?: OcrSource | undefined;

  /**
   * Inner boxes to OCR separately after one parent match.
   * Rects are relative to the match crop (same space as ocrRect).
   */
  parts?: FieldPart[] | undefined;
}

/** One inner value box on a shared-label row (name, city/state, phones). */
export interface FieldPart extends Rect {
  name: string;
  charset?: string | Charset | undefined;
  swaps?: OcrSwaps | undefined;
  overflow?: OcrOverflow | undefined;
  read?: FieldRead | undefined;
  /** Read the full current value region (including unchanged defaults). Default: changes. */
  ocrSource?: OcrSource | undefined;
}

/**
 * Result from extracting a single element
 */
export interface ElementResult {
  checkbox?: import('./checkbox-states.js').CheckboxEvidence;
  /** Evidence from the last template lookup. Label confidence alone cannot confirm a value. */
  appearance?: import('./template-evidence.js').AppearanceEvidence;
  /** Element name/identifier */
  name: string;
  
  /** Extracted value (text for fields, "checked"/"unchecked" for checkboxes, etc.) */
  value: string;
  /** Unavailable is neither an empty nor a filled value. Omitted means available. */
  valueState?: 'unavailable';
  unavailableReason?: string;

  
  /** Match confidence score (0-1) */
  confidence?: number | undefined;
  
  /** Location of the element on screen */
  location: Rect;

  /** Value box in screen space (label crop stays on `location`). Used by fill(). */
  ocrLocation?: Rect | undefined;

  /** Template match on blank.png. Differs from `location` when the window moved. */
  blankLocation?: Rect | undefined;
  
  /** Whether the element is in its empty/default state */
  isEmpty: boolean;
  
  /** Type of element */
  type?: ElementType | undefined;
  
  /** Declared by the matched variant. Independent of the checkbox value. */
  enabled?: boolean;
  /** Which variant matched (if element has variants) */
  variant?: string | undefined;
  /** Why matching could not establish a unique saved state. */
  variantRejection?: string | undefined;
  /** Indistinguishable appearances when no unique variant can be established. */
  variantCandidates?: string[];
  
  /** Custom metadata from custom matcher (e.g., { percentage: 47 }) */
  metadata?: Record<string, any> | undefined;

  /** Per-box OCR when the element was authored with parts. */
  parts?: ElementResult[] | undefined;

  /** Original observation from a custom OCR reader before normalization. */
  ocrRead?: { reader: string; rawText: string } | undefined;

  /** Crop PNG to attach on the assertion step, not on waitFor. */
  traceImage?: Buffer | undefined;

  /** Attachment title for `traceImage`. */
  traceName?: string | undefined;
}

/**
 * Result from comparing a form/screen
 */
export interface ScreenComparison {
  /** All extracted elements */
  elements: ElementResult[];
  
  /** Total elements checked */
  totalElements: number;
  
  /** Number of elements with content/active state */
  filledElements: number;
  
  /** Number of elements in empty/default state */
  emptyElements: number;
}

/**
 * Rectangle coordinates
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Point coordinates
 */
export interface Point {
  x: number;
  y: number;
}

/**
 * Template matching result
 */
export interface MatchResult {
  location: Point;
  confidence: number;
  rect: Rect;
}

// Legacy type aliases for backward compatibility
/** @deprecated Use ElementConfig instead */
export type FieldConfig = ElementConfig;

/** @deprecated Use ElementResult instead */
export type FieldResult = ElementResult;

/** @deprecated Use ScreenComparison instead */
export type FormComparison = ScreenComparison;
