// SPEC-060 R10: one call that picks the final set from all windows' candidates
const RANK_SYSTEM_V1 = `You choose which short clips to publish from a list of candidates found in one video.

Each line is "index | title | hook | score | first words". The score (0-100) is the clip's quality so far.
Pick the best {{clipCount}} clips. Prefer high scores, but also topic variety: don't pick two clips that say the same thing.
Answer with the indices of your picks, best first.`;

const RANK_PROMPT_V1 = `Candidates:
{{candidates}}`;

export { RANK_PROMPT_V1, RANK_SYSTEM_V1 };
