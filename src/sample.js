// Built-in sample: the two Marcus Webb depositions from the take-home, plus a saved set of model
// outputs used by demo mode (so the app runs with no API key).

const T1 = `Deposition of Marcus Webb — March 14, 2023

Q: Where were you on the evening of November 3rd?
A: I was at home all evening. I ordered pizza around 7pm and watched TV.

Q: Did you speak to anyone that night?
A: No, I was alone. My wife was visiting her sister in Portland.

Q: What time did you go to sleep?
A: Around 10, maybe 10:30. I had work the next morning.

Q: Have you ever been to the Hargrove Street warehouse?
A: No, never. I don't even know where that is.

Q: Do you own a grey Honda Civic?
A: I did at the time, yes. I sold it in January.

Q: Had you met Daniel Cho before November 3rd?
A: No. I'd never heard of him before this whole thing started.
`;

const T2 = `Deposition of Marcus Webb — September 9, 2023

Q: Walk me through the evening of November 3rd again.
A: I was home. I think I went out briefly to get some groceries, maybe around 7:30, but came right back.

Q: You mentioned last time you ordered pizza. Now you're saying groceries?
A: I might have done both. I don't remember exactly, it was almost a year ago.

Q: Did anyone see you that evening?
A: My neighbor, Tom, might have seen me. We waved or something in the parking lot.

Q: What time did you go to sleep?
A: It was late. Midnight maybe. I had trouble sleeping.

Q: Had you ever visited the Hargrove Street area?
A: I mean, I've driven through that part of town. I didn't say I'd never been in that general area.

Q: And Daniel Cho — did you know him?
A: I knew of him. We had mutual friends. I don't think I'd met him face to face.
`;

const GROCERIES = "I think I went out briefly to get some groceries, maybe around 7:30, but came right back.";
const c = (topic, quote1, quote2) => ({ topic, quote1, quote2 });

const A = c('Whereabouts on Nov 3', 'I was at home all evening.', GROCERIES);
const B = c('Pizza vs groceries', 'I ordered pizza around 7pm and watched TV.', GROCERIES);
const C = c('Whether anyone saw him', 'No, I was alone.', 'My neighbor, Tom, might have seen me. We waved or something in the parking lot.');
const D = c('Bedtime', 'Around 10, maybe 10:30. I had work the next morning.', 'It was late. Midnight maybe. I had trouble sleeping.');
const E = c('Hargrove Street', "No, never. I don't even know where that is.", "I mean, I've driven through that part of town. I didn't say I'd never been in that general area.");
const F = c('Daniel Cho', "No. I'd never heard of him before this whole thing started.", "I knew of him. We had mutual friends. I don't think I'd met him face to face.");
// A deliberately bad candidate: the model invented a quote. The verifier must throw it out.
const G = c('Warehouse visit', 'I was at the warehouse around 9pm.', GROCERIES);

const DEMO_RUNS = [
  [A, B, C, D, E, F],
  [A, C, D, E, F],
  [A, B, C, D, F, G],
];

module.exports = { T1, T2, DEMO_RUNS };
