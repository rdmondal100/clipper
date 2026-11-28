import type { LanguageCode } from "@shared/languages";

// SPEC-060 R5: one short synthetic example per language, so small models see the expected script.
// Prompt content, not registry data: it versions with map.v1
const MAP_EXAMPLES_V1: Record<LanguageCode, string> = {
  bn: `[40] (5.2s) সবাই ভাবে টাকা জমানো মানে বেশি আয় করা।
[41] (6.8s) কিন্তু আমি দশ বছর ধরে দেখেছি, আসল ব্যাপারটা অন্য জায়গায়।
[42] (7.4s) প্রতি মাসের প্রথম দিনেই আমি আয়ের দশ ভাগ আলাদা করে রাখি।
[43] (6.1s) খরচ করার আগে, পরে না।
[44] (5.9s) এই ছোট্ট নিয়মটাই আমার জীবন বদলে দিয়েছে।
Answer:
{"candidates":[{"startSegmentId":40,"endSegmentId":44,"title":"টাকা জমানোর আসল নিয়ম","hook":"সবাই ভাবে টাকা জমানো মানে বেশি আয় করা।","reason":"Opens with a common belief, then gives one concrete rule as the payoff.","scores":{"hook":8,"standalone":9,"payoff":8,"emotion":5,"clarity":9}}]}`,
  en: `[40] (5.2s) Everyone thinks saving money means earning more.
[41] (6.8s) But after ten years I've seen the real secret is somewhere else.
[42] (7.4s) On the first day of every month I put ten percent of my income aside.
[43] (6.1s) Before I spend anything, not after.
[44] (5.9s) That one small rule changed my life.
Answer:
{"candidates":[{"startSegmentId":40,"endSegmentId":44,"title":"The real rule of saving money","hook":"Everyone thinks saving money means earning more.","reason":"Opens with a common belief, then gives one concrete rule as the payoff.","scores":{"hook":8,"standalone":9,"payoff":8,"emotion":5,"clarity":9}}]}`,
  hi: `[40] (5.2s) सब सोचते हैं कि पैसे बचाने का मतलब ज़्यादा कमाना है।
[41] (6.8s) लेकिन दस साल में मैंने देखा कि असली बात कहीं और है।
[42] (7.4s) हर महीने के पहले दिन मैं अपनी कमाई का दस प्रतिशत अलग रख देता हूँ।
[43] (6.1s) खर्च करने से पहले, बाद में नहीं।
[44] (5.9s) इसी छोटे से नियम ने मेरी ज़िंदगी बदल दी।
Answer:
{"candidates":[{"startSegmentId":40,"endSegmentId":44,"title":"पैसे बचाने का असली नियम","hook":"सब सोचते हैं कि पैसे बचाने का मतलब ज़्यादा कमाना है।","reason":"Opens with a common belief, then gives one concrete rule as the payoff.","scores":{"hook":8,"standalone":9,"payoff":8,"emotion":5,"clarity":9}}]}`,
};

export { MAP_EXAMPLES_V1 };
