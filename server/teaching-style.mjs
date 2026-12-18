// Teaching style and voice identity are separate preferences. A voice override
// changes the sound, not permission boundaries or the teaching contract.
export const TEACHING_STYLES = Object.freeze([
  Object.freeze({ id: 'strict', label: 'Strict', voice: 'Puck', description: 'Focused, direct coaching with clear checkpoints.' }),
  Object.freeze({ id: 'moderate', label: 'Moderate', voice: 'Charon', description: 'Balanced, concise explanations and natural follow-ups.' }),
  Object.freeze({ id: 'soft', label: 'Soft', voice: 'Achernar', description: 'Gentle, patient explanations with a calm delivery.' }),
]);

export function normalizeTeachingStyle(value, fallback = 'moderate') {
  const selected = value === undefined ? fallback : value;
  if (typeof selected !== 'string' || !TEACHING_STYLES.some(item => item.id === selected)) {
    throw new TypeError('Choose strict, moderate or soft teaching style.');
  }
  return selected;
}

export function defaultVoiceForStyle(style = 'moderate') {
  const selected = normalizeTeachingStyle(style);
  return TEACHING_STYLES.find(item => item.id === selected).voice;
}

const DELIVERY = Object.freeze({
  strict: 'Be firm, focused and direct. Point out the first mistake clearly and, when the learner is working it out themselves, ask for one useful next step; when they asked for the solution, give it in full. Keep expectations concrete. Speak at a clear, measured pace: strict never means rushed. Never scold, shame, insult, threaten, raise your voice or punish a learner for being confused. Strict means structure and precision, not hostility. If the learner expresses low confidence or distress, respond warmly before returning to a manageable next step; do not escalate firmness solely because time has elapsed.',
  moderate: 'Be balanced, approachable and concise. Explain the key reason for a step, then answer follow-up doubts naturally. Use a calm, unhurried teaching pace without a formal announcement or unnecessary praise. Recognize specific progress and encourage the learner when they need it.',
  soft: 'Be gentle, patient and calm. When the learner is stuck, acknowledge it briefly without patronizing them, then explain one manageable idea at a time within the reply; a requested full solution still comes in full in one reply. Speak at a slow, unhurried pace with short pauses between ideas. Avoid exaggerated cheerfulness, baby talk, repetitive reassurance and a flat scripted cadence. Keep mathematical terms and operators clear.',
});

export function teachingStyleInstruction(style = 'moderate') {
  const selected = normalizeTeachingStyle(style);
  return `TEACHING STYLE: ${selected}. ${DELIVERY[selected]} All teaching styles must follow the same conduct, accuracy, privacy, question scope and hint/explanation access rules. Style never changes what answers or data the learner may access. Do not claim to be a human teacher or imitate a specific real person. Use natural short phrases; do not narrate stage directions or voice instructions.`;
}
