import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DATABASE_URL ||= process.env.TEST_DATABASE_URL;
const { findMatch, alike, plain, spoken, english } = await import('../lib/transcripts.js');
const v = (platform, id, title, day, text = null) => ({ platform, id, title, posted_at: `2026-12-${day}T18:00:00Z`, text });
test('same name within about two days matches, anything else does not', () => {
  const t = v('TikTok', 't', 'Meal deductions! #taxes', '10');
  assert.equal(findMatch(t, [t, v('Facebook', 'f', 'Meal Deductions #realtaxguy', '12', 'x')]).id, 'f');
  assert.equal(findMatch(t, [t, v('Facebook', 'f', 'Meal Deductions', '13', 'x')]), undefined);
  assert.equal(findMatch(t, [t, v('Facebook', 'f', 'Home office deductions', '10', 'x')]), undefined);
  assert.equal(findMatch(t, [t, v('TikTok', 'u', 'Meal Deductions', '10', 'x')]), undefined);
  assert.equal(findMatch(t, [t, v('Facebook', 'f', 'Meal Deductions', '10')]), undefined);
});
test('two videos with the same vague name each get their own', () => {
  const a = v('TikTok', 'a', "Here's what happens #irs", '10'), b = v('TikTok', 'b', 'Here’s what happens #llc', '11');
  const fa = v('Instagram', 'fa', 'Here’s what happens #irs', '11', 'A'), fb = v('Instagram', 'fb', "Here's what happens #llc", '10', 'B');
  assert.equal(findMatch(a, [a, b, fa, fb]).id, 'fa'); assert.equal(findMatch(b, [a, b, fa, fb]).id, 'fb');
  assert.equal(findMatch(a, [a, b, fb]), undefined); // The only one left belongs to b.
});
test('longer captions still match, and different ones do not', () => {
  assert.ok(alike('How to write off your truck in 2026', 'How to write off your truck in 2026 the right way, step by step #tax') > 0);
  assert.equal(alike('How to pay your kids tax free', 'How to write off your truck'), 0); assert.equal(alike('#tax #irs', '#tax #llc'), 0);
});
test('translated captions are told apart from English', () => {
  assert.ok(english('This one I love the most. Meals are an automatic audit.')); assert.ok(english('Stop overpaying.')); assert.ok(english(''));
  for (const t of ['Oke semua orang ini adalah waktu yang paling indah tahun ini', 'Vamos a hablar un poco más de los vídeos que están ahí fuera', 'Queres estar no negócio e tens medo de todos os passos que t', 'నేను తగ్గింపుల మరొక జాబితా పొందాను', 'Chúng ta đang tiến gần đến cuối năm rồi các bạn có lời khuyên']) assert.ok(!english(t), t);
  assert.equal(spoken('The The The'), '');
});
test('caption files and sound notes turn into plain words', () => {
  assert.equal(plain('WEBVTT\n\n1\n00:00 --> 00:01\n<c>Hi there</c>\n\n2\n00:01 --> 00:02\nHi there\nfriend'), 'Hi there friend');
  assert.equal(spoken(' [Music] (laughs) Okay ♪ then'), 'Okay then'); assert.equal(spoken('[MUSIC PLAYING]'), '');
});
