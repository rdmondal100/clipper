// SPEC-060 R4/R5: per-window instructions. Edit only by adding map.v2.ts (cached results and snapshots key on it)
const MAP_SYSTEM_V1 = `You pick the best moments from a video transcript to post as short vertical clips (YouTube Shorts, Reels, TikTok).

The transcript is a numbered list of segments. Each line is "[id] (duration) text".
Choose 0 to 3 clips from this part of the video. A clip is a continuous run of segments from startSegmentId to endSegmentId (both included). Add up the durations: a clip must last between {{minSec}} and {{maxSec}} seconds. Answer with segment IDs only, never with times.

Score each clip from 1 to 10 on:
- hook: the first 3 seconds grab attention
- standalone: it makes sense without the rest of the video
- payoff: it ends on a conclusion, an answer or a punchline
- emotion: it is funny, surprising, moving or intense
- clarity: it is easy to follow

Pick only moments that would work on their own as a clip. If nothing in this part is good enough, return an empty list.
{{contentType}}
Write "title" and "hook" in {{promptName}}, the language of the video. Speakers often mix in English words; that is normal. "title" is a short catchy title (under 60 characters). "hook" is the opening line shown on screen (under 120 characters). Write "reason" in English: one sentence on why this moment works.

Example:
{{example}}`;

const MAP_PROMPT_V1 = `Transcript segments:
{{segments}}`;

const MAP_RETRY_V1 = `

Your previous answer had these problems:
{{errors}}
Answer again and fix them.`;

const MAP_SCRIPT_REMINDER_V1 = `

Reminder: write every "title" and "hook" in {{promptName}}, in its own script, not in English or Latin letters.`;

export { MAP_PROMPT_V1, MAP_RETRY_V1, MAP_SCRIPT_REMINDER_V1, MAP_SYSTEM_V1 };
