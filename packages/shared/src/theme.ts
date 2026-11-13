/** Theme and print spec as versioned config (TBD-04, TBD-08, TBD-09 defaults). Change values here, never in code paths. */

export interface PhotoSlot {
  widthIn: number;
  heightIn: number;
}

export interface Theme {
  id: string;
  version: number;
  fonts: { body: string; heading: string };
  bodySizePt: number;
  /** Words of chapter text per page before a new page starts. */
  wordsPerPage: number;
  photo: { full: PhotoSlot; smaller: PhotoSlot; minPpi: number };
  /** Narrative voice settings for chapter drafting. */
  voice: { viewpoint: string; formality: string; humour: string; readingLevel: string };
  /** Words the chapter draft aims for. */
  chapterWordBudget: number;
  audioCue: (button: number) => string;
  colours: { paper: string; ink: string; accent: string };
}

export interface PrintSpec {
  id: string;
  trimWidthIn: number;
  trimHeightIn: number;
  bleedMm: number;
  safeMm: number;
  pageMultiple: number;
  /** Placeholder until the printer's spec sheet: spine width per interior page. */
  spineMmPerPage: number;
}

export const CLASSIC_V1: Theme = {
  id: 'classic',
  version: 1,
  fonts: {
    body: "Georgia, 'Times New Roman', serif",
    heading: "Georgia, 'Times New Roman', serif",
  },
  bodySizePt: 11,
  wordsPerPage: 170,
  photo: {
    full: { widthIn: 6.4, heightIn: 4.8 },
    smaller: { widthIn: 3.6, heightIn: 2.7 },
    minPpi: 200,
  },
  voice: {
    viewpoint: 'third person, the group as "they"',
    formality: 'warm and plain',
    humour: 'only if a claim is funny',
    readingLevel: 'easy',
  },
  chapterWordBudget: 400,
  audioCue: (n) => `Press ${n} to hear this chapter`,
  colours: { paper: '#fbf8f3', ink: '#1f1b16', accent: '#8a3b12' },
};

/** TBD-08/09 defaults: 8 × 8 in, 3 mm bleed, page count multiple of 4. Treat PDFs as intermediate until printer preflight. */
export const DEFAULT_PRINT_SPEC: PrintSpec = {
  id: 'default-8x8@1',
  trimWidthIn: 8,
  trimHeightIn: 8,
  bleedMm: 3,
  safeMm: 12.7,
  pageMultiple: 4,
  spineMmPerPage: 0.06,
};

const THEMES: Record<string, Theme> = { 'classic@1': CLASSIC_V1 };
export function getTheme(id: string, version: number): Theme {
  const t = THEMES[`${id}@${version}`];
  if (!t) throw new Error(`unknown theme ${id}@${version}`);
  return t;
}

export const MM_PER_IN = 25.4;
