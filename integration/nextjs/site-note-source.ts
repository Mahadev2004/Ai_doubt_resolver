import 'server-only'
import type { ClySiteNoteResolver } from './site-materials'

/**
 * Connect the real website's authorized notes loader here during integration.
 * The supplied ZIP contains the QA catalogue interface, authored hints and
 * solutions, and CAT review explanations, but no separate notes/CMS source.
 * No guessed endpoint or copied local note bank is used.
 *
 * Assign an async ClySiteNoteResolver that reads the website's own source with
 * verified userId, question/topic and entitlement checks. Return bounded
 * {status, materials}; use access:'explain' unless the learner may already see
 * the excerpt before answer reveal. It runs on each question bootstrap, so
 * edited website notes update context without retraining or rebuilding.
 * Set CLY_REQUIRE_SITE_NOTES=true to fail clearly until this is connected.
 */
export const resolveAdditionalClySiteNotes: ClySiteNoteResolver | undefined = undefined
