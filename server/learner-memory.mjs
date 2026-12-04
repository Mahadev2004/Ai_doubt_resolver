import { VOICES } from './public-config.mjs';

// Only explicit teaching preferences and learner-labelled presentation feedback
// belong here. No transcript text, personality labels or inferred mastery.
export const LEARNING_APPROACHES = Object.freeze(['step_by_step', 'example_first', 'concept_first', 'concise']);
export const LEARNING_VOICES = VOICES;
export const DEFAULT_LEARNING_PREFERENCES = Object.freeze({
  approach: 'auto', language: 'auto', pace: 'normal', teachingStyle: 'auto', voice: 'auto',
});
export const LEARNING_FEEDBACK_LIMIT = 60;

const VALUES = Object.freeze({
  approach: ['auto', ...LEARNING_APPROACHES],
  language: ['auto', 'en', 'hi'],
  pace: ['normal', 'slow'],
  teachingStyle: ['auto', 'strict', 'moderate', 'soft'],
  voice: ['auto', ...LEARNING_VOICES],
});
const OUTCOMES = Object.freeze(['helpful', 'not_helpful', 'incorrect']);

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function valid(condition, message) { if (!condition) throw new TypeError(message); }

/** Strict allowlist prevents free-text memory or account selectors entering it. */
export function validateLearningPreferencesPatch(patch) {
  valid(object(patch) && Object.keys(patch).length > 0
    && Object.keys(patch).every(key => ['enabled', 'preferences'].includes(key)), 'Choose valid learning preferences.');
  const result = {};
  if (Object.hasOwn(patch, 'enabled')) {
    valid(typeof patch.enabled === 'boolean', 'Learning memory must be enabled or paused.');
    result.enabled = patch.enabled;
  }
  if (Object.hasOwn(patch, 'preferences')) {
    const value = patch.preferences;
    valid(object(value) && Object.keys(value).length > 0, 'Choose at least one learning preference.');
    result.preferences = {};
    for (const [key, selected] of Object.entries(value)) {
      valid(Object.hasOwn(VALUES, key) && typeof selected === 'string' && VALUES[key].includes(selected), 'Choose a supported learning preference.');
      result.preferences[key] = selected;
    }
  }
  return result;
}

/** A learner labels the presentation they are evaluating, not a hidden model guess. */
export function validateLearningFeedback(value) {
  if (value === null) return null;
  valid(object(value) && Object.keys(value).length === 2
    && Object.keys(value).every(key => ['approach', 'outcome'].includes(key))
    && LEARNING_APPROACHES.includes(value.approach) && OUTCOMES.includes(value.outcome), 'Choose an explanation approach and feedback outcome.');
  return { approach: value.approach, outcome: value.outcome };
}

function evidence(rows, scope) {
  const approaches = LEARNING_APPROACHES.map(approach => ({ approach, helpful: 0, notHelpful: 0 }));
  const result = { ratedReplies: rows.length, helpful: 0, notHelpful: 0, incorrect: 0, approaches, scope };
  for (const row of rows) {
    validateLearningFeedback({ approach: row.approach, outcome: row.outcome });
    if (row.outcome === 'incorrect') { result.incorrect++; continue; }
    const key = row.outcome === 'helpful' ? 'helpful' : 'notHelpful';
    result[key]++;
    approaches.find(item => item.approach === row.approach)[key]++;
  }
  return result;
}

function supportedChoice(value) {
  let winner = null;
  for (const item of value.approaches) {
    const count = item.helpful + item.notHelpful;
    const score = (item.helpful + 1) / (count + 2);
    if (count < 3 || item.helpful < 2 || item.helpful <= item.notHelpful || score < 0.6) continue;
    // Stable approach order breaks equal scores. No random experimentation with
    // a student's explanations and no self-reinforcing model-generated votes.
    if (!winner || score > winner.score) winner = { approach: item.approach, score, evidenceCount: count };
  }
  return winner;
}

/** feedback is ordered newest first by the store; only 60 recent labels count. */
export function buildLearningProfile({ enabled = true, preferences = {}, feedback = [], topic, updatedAt = null } = {}) {
  valid(typeof enabled === 'boolean', 'Invalid memory state.');
  // A voice saved before 1.13.0 that is no longer offered (Puck, Aoede...) reads as the default,
  // so an old saved choice never blocks the profile or a voice session.
  const stored = object(preferences) && typeof preferences.voice === 'string' && !VALUES.voice.includes(preferences.voice)
    ? { ...preferences, voice: 'auto' } : preferences;
  const selected = { ...DEFAULT_LEARNING_PREFERENCES,
    ...(Object.keys(stored).length ? validateLearningPreferencesPatch({ preferences: stored }).preferences : {}) };
  valid(Array.isArray(feedback), 'Invalid learning feedback.');
  valid(topic === undefined || (typeof topic === 'string' && topic.length > 0 && topic.length <= 200), 'Invalid learning topic.');
  const recent = feedback.slice(0, LEARNING_FEEDBACK_LIMIT);
  let facts = evidence(recent, 'account');
  let choice = supportedChoice(facts);
  if (topic !== undefined) {
    const topicFacts = evidence(recent.filter(item => item.topic === topic), 'topic');
    const topicChoice = supportedChoice(topicFacts);
    if (topicChoice) { facts = topicFacts; choice = topicChoice; }
  }
  let recommendation = { approach: 'step_by_step', source: 'default', evidenceCount: 0 };
  if (enabled && selected.approach !== 'auto') recommendation = { approach: selected.approach, source: 'preference', evidenceCount: 0 };
  else if (enabled && choice) recommendation = { approach: choice.approach, source: 'feedback', evidenceCount: choice.evidenceCount };
  return { enabled, preferences: selected, recommendation, evidence: facts, updatedAt };
}
