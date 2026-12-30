// Starter templates for the content library (structures, not copy to reuse).
// `was`: the title of the first (Vietnamese) version. A library that still holds that version,
// unedited, is moved to this one at start-up (see openStore in store/index.mjs).
export const SEED_TEMPLATES = [
  {
    was: "PAS: Nỗi đau · Khuếch đại · Giải pháp",
    title: "PAS: Problem · Agitate · Solution",
    platform: "facebook",
    tags: ["sales", "conversion"],
    body: `1. Problem: name the customer's pain in one sentence (the first line).
2. Agitate: what happens if it isn't solved, concrete and everyday (2 to 3 sentences).
3. Solution: how the product or service solves it, 2 to 3 main benefits.
4. CTA: one single action (message us / comment / tap the link).`,
  },
  {
    was: "AIDA: Chú ý · Quan tâm · Mong muốn · Hành động",
    title: "AIDA: Attention · Interest · Desire · Action",
    platform: "facebook",
    tags: ["ads"],
    body: `1. Attention: an opening line that sparks curiosity or a surprising number.
2. Interest: details that make the reader feel it's about them.
3. Desire: benefits + real proof (real reviews, real numbers).
4. Action: a clear CTA with a reason to act now (a real offer).`,
  },
  {
    was: "Kể chuyện: Trước · Biến cố · Sau",
    title: "Story: Before · Turning point · After",
    platform: "facebook",
    tags: ["brand", "storytelling"],
    body: `1. Setting: the character (you or a real customer) and how things were.
2. The problem: the difficulty they ran into.
3. Turning point: what changed (tied to your product or know-how).
4. The result + the lesson learned.
5. An open question for the reader.`,
  },
  {
    was: "Listicle: N mẹo / N sai lầm",
    title: "Listicle: N tips / N mistakes",
    platform: "facebook",
    tags: ["education", "save-worthy"],
    body: `1. Headline: "N [tips/mistakes/ways] to [desired result]".
2. A list of N points, 1 to 2 lines each, each starting with a verb.
3. Save the best point for last (keeps people reading).
4. Close: "Save this for later" or ask "Which one helped you most?".`,
  },
  {
    was: "Threads: Quan điểm gây tranh luận",
    title: "Threads: A hot take",
    platform: "threads",
    tags: ["engagement", "reply"],
    body: `1. One short opinion that goes against the crowd (1 sentence at most).
2. 1 to 2 sentences of reasons from real experience.
3. Ask back: "What do you think?" / "Anyone else feel the same?".
300 characters at most, no hashtags.`,
  },
  {
    was: "Threads: Hỏi cộng đồng",
    title: "Threads: Ask the community",
    platform: "threads",
    tags: ["engagement"],
    body: `1. The specific situation you're in (1 to 2 sentences).
2. A question with 2 to 3 clear options so it's easy to answer.
3. Promise to share a round-up of the answers later.`,
  },
  {
    was: "Video ngắn: Hook · Giá trị · CTA (30 đến 45 giây)",
    title: "Short video: Hook · Value · CTA (30 to 45 s)",
    platform: "tiktok",
    tags: ["reels", "script"],
    body: `Hook (0 to 3 s): a spoken line + on-screen text naming the result or the pain.
Body (3 to 35 s): 3 scenes, one idea each: voice-over + footage + text overlay.
CTA (35 to 45 s): follow / comment a keyword / see the link in bio.
Caption 150 characters at most + 3 to 5 hashtags.`,
  },
];
