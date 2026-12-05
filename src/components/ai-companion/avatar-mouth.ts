/** Three deliberately simple mouth poses, driven only by actual reply audio. */
export type MouthPose = 'closed' | 'slight' | 'open'
export function avatarMouthPose(level: number, speaking: boolean, paused = false): MouthPose {
  if (!speaking || paused || !Number.isFinite(level) || level < 0.035) return 'closed'
  return level < 0.26 ? 'slight' : 'open'
}
export function avatarVariant(voice?: string): 'female' | 'kore' | 'charon' {
  return voice === 'Puck' ? 'kore' : voice === 'Charon' ? 'charon' : 'female'
}
