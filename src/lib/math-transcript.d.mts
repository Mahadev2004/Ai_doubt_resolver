export type MathTranscriptOptions = {
  final?: boolean;
  knownMath?: readonly { latex: string }[];
};

/** Display-only recovery of known leaked math calls in an assistant transcript. */
export function normalizeMathTranscript(text: string, options?: MathTranscriptOptions): string;
