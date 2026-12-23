/**
 * Everything the half board takes from the app around it. In another app, change only this file: on
 * the Clymber website "ai-companion" below becomes "cly-tutor".
 */
export { ClyMarkdown } from '@/components/ai-companion/ClyMarkdown'
export { ClyMathText } from '@/components/ai-companion/ClyMathText'
export { CLY_HIGHLIGHT_EVENT, ClyVisual, type ClyHighlight, type ClyVisualSpec } from '@/components/ai-companion/ClyVisual'
export type { GuidedStep } from '@/audio/guided-timeline'
export { api, type Question } from '@/lib/cly-api'
export { readMathSnippets } from '@/lib/math-types'
export { cn } from '@/lib/utils'
