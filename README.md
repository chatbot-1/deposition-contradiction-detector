# Deposition contradiction detector

Compares two depositions from the same witness and sorts what it finds into **direct** contradictions,
**inferential** contradictions, and **filtered out** false positives. Every confidence score is computed by
this project's own rules. The model supplies none.

## Run it

```bash
npm install && npm start
```

Open http://localhost:3000. Needs Node 18 or newer.

- **No API key:** demo mode. It analyzes the built-in sample using saved model output, so you can see everything working.
- **With a key:** copy `.env.example` to `.env`, set `ANTHROPIC_API_KEY`, restart. Paste any two transcripts (`Q:` / `A:` lines).
  Uses `claude-sonnet-5-5` by default (`MODEL=` in `.env` to change). One analysis is 3 calls of roughly 1,100 input +
  400 output tokens for a short transcript, about 2 cents. The server logs token usage per call. Set `DEMO=1` to force demo mode.
- Tests: `npm test` (19 tests, no network or key needed).

## How it works

```
transcripts ──► Claude (3 passes) ──► candidate pairs + exact quotes ──► OUR RULES ──► direct / inferential / filtered + score
```

**The model only proposes.** It returns `{topic, quote1, quote2}` and nothing else: no type, no severity, no confidence.
The reply is constrained by a JSON schema (structured output), and anything beyond those three fields is discarded.
Three passes run in parallel. Sampling makes them vary, and our code counts how many passes found the same pair.
The call uses the official `@anthropic-ai/sdk` (`src/llm.js`) at low effort, because finding candidates is extraction
and the judging happens in our code.

**Our code decides**, in this order (`src/classify.js`):

1. **Evidence check.** Each quote must exist in its transcript (word-for-word, or at least 75% similar to one passage).
   Quotes under 3 words count only if they are a witness's whole answer and only one answer matches ("Around 11." yes, "No." no).
   If not, the candidate is discarded as an invented quote and listed under *Filtered out* so it is never silently lost.
2. **Stance rules** (R1-R4): pairs of claims that exclude each other. Direct = flat opposites (home all evening vs went out;
   never heard of vs knew of). Inferential = needs one more step (alone vs a neighbour waved; never been vs drove through).
   Checked before step 3, because no "I did both" can make logically opposite claims both true.
3. **Reconciled by the witness?** If a later answer says "both" / "as well" about the same subject, it is a false
   positive. ("I might have done both" resolves pizza vs groceries.)
4. **Time rule (T1).** Times about the same thing (both about sleep, or the answers or the questions that prompted them
   share a content word) are compared as ranges. Within **30 min** when either side is hedged
   ("around", "maybe"), or **10 min** when both are plain, it is ordinary imprecision and is filtered out ("around 8" vs "8:05").
   Beyond that, it is *direct* if both were stated plainly and *inferential* if hedged.
5. Anything no rule recognises goes to *Filtered out* as "No conflict recognised" with a prompt to review manually.

## Confidence (0-100)

Sum of four parts, each shown in the UI with a one-line reason. The total is the sum rounded.

| Part | Max | How it is computed |
|---|---|---|
| Quote accuracy | 25 | 25 × similarity of the weaker quote to the transcript (1.0 if word-for-word) |
| Conflict strength | 40 | 40 × rule strength. Inferential findings × 0.8. For times, strength = 0.4 + 0.3 × (gap ÷ allowance − 1), clamped to 0.4-1.0 |
| Witness certainty | 20 | 20 − 5 per distinct hedging marker across both quotes (floor 0) |
| Model agreement | 15 | 15 × (passes that found this pair ÷ passes that succeeded) |

Rule strengths: R1 1.00, R2 0.90, R3 0.70, R4 0.55 (R4 is weaker because the witness narrowed "warehouse" to "area").
Bands: 80+ high, 60-79 medium, below 60 low. Worked example, "home all evening" vs "went out for groceries":
25 + 40 + 5 (three hedges: *I think*, *maybe*, *around*) + 15 = **85**. `test/analyze.test.js` pins every number in the sample.

## What I changed, and what I left alone

**Changed**
- Moved the API call server-side (the browser never sees a key) and added input validation and clear errors.
- The model no longer classifies or scores. Types come from rules; scores come from the formula above.
- Quotes are verified against the transcript, and the UI shows the transcript's own words, not the model's paraphrase.
- Added the third bucket properly: false positives are kept out of the findings but listed with the reason, so a lawyer can overrule us.
- New UI: transcripts side by side with the selected finding highlighted, per-finding score breakdown, tabs by type.
- Demo mode and tests, so it runs first try with no key.
- Live mode, after testing against the real API: switched to the official SDK, removed `temperature` (current models
  reject it), added a JSON schema for the reply and clear errors for a bad key, a refusal or a truncated reply.
- Two rule bugs found in live runs, each pinned by a test: a longer quote mentioning pizza made "home all evening vs
  went out" look reconciled, and "Around 8, I'd say" vs "At 8:05" was not recognised as the same topic.
- Short answers like "Around 11." were rejected as unverifiable and wrongly labelled as invented quotes. They are now
  accepted when they are a whole answer that appears exactly once.

**Left alone**
- The Claude-finds-candidates idea and the sample depositions. Those were fine.
- The model's severity labels were dropped rather than rebuilt: severity is a legal judgement, so the app shows type and confidence only.

## Known limits (deliberate trade-offs)

- Stance rules cover the kinds of conflict in the sample (presence, company, acquaintance, place history, bedtimes/clock times).
  A real contradiction about something else lands in *Filtered out → No conflict recognised* for manual review. It is never hidden.
  New conflict types are added as one entry in `RULES` (`src/classify.js`).
- Rules are English-only and keyword-based. A production system would add an entity/event extractor.
- Demo mode uses saved model output (including one deliberately invented quote, to show the evidence check working).
- Tested live on the sample and on one new transcript pair (a car accident). On the new pair Claude proposed six real
  conflicts with exact quotes, but only the time pair was recognised by a rule; the other five (drinking, seeing the
  crash, car colour, number of passengers, phone use) landed in *No conflict recognised*. The rule table is the part
  that needs to grow for each new kind of case. I chose not to keep adding regexes for one test case.
