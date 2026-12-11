export type MathTranscriptOptions = {
  final?: boolean;
  knownMath?: readonly { latex: string }[];
};

/** Display-only recovery of known leaked math calls in an assistant transcript. */
export function normalizeMathTranscript(text: string, options?: MathTranscriptOptions): string;

/** Registers KaTeX for checking recovered equations (the server at start, the panel once loaded). */
export function setLatexEngine(katex: { renderToString(latex: string, options?: object): string } | null): void;

/** Turn leftover escaped line breaks (a literal backslash-n) into real ones, keeping LaTeX commands and code. */
export function repairEscapedBreaks(text: string): string;
