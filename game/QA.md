# QA report

Development build, play money only. Not real-money ready: the RNG is not certified.

## What was tested

| Area | Check | Result |
| --- | --- | --- |
| Maths | `math/tests` rule tests | 19 passed |
| Schema | All 491 golden rounds validate against `game/schema/round.schema.json` | Passed |
| Server | 3,000 seeded spins validate; balance arithmetic exact in integer minor units | Passed |
| Server | Buys work on `default`, return 403 on `gb`; super buy start marks are 5, 10 or 15 | Passed |
| Server | Off-ladder bets rejected (422); GB 2.5 s cycle enforced (429); seeded server repeats rounds | Passed |
| Server | 200,000 spins: hit rate 31.7% ± 0.4, free spins between 1 in 220 and 1 in 310 | Passed |
| Client | Timeline total equals the record win for every golden round; marks equal `marks_after` | Passed |
| Client | 6,250 pre-drawn engine rounds build timelines with matching totals and consistent slides | Passed |
| Browser | Base spins, a Grudge Match buy, a full Title Fight, tier panel, outro, rules screen | Ran with no console errors |
| Browser | GB preset: no buy sign, no autoplay, no speed-up, net position and session time shown | Confirmed |
| Browser | Replay of `golden/free_spins.json` and static demo mode | Ran with no errors |

| Browser | Title Fight played at each violence level (0, 1, 2) after the dark restyle | Ran with no console errors |

## Known gaps

- Sound is in, but the mix (levels, which take plays where) has only been checked by measurement, not by ear on real devices.
- Base-game cluster wins at or below the stake still play a hit sound and show a pay popup. Review against no-celebration rules (GB RTS 14F) before a regulated launch.
- Landscape only. The stage scales to fit, so a phone held upright shows a small letterboxed game. A portrait layout is not designed.
- The full 10,000-round soak through the browser was not run. The timeline soak covers 6,250 rounds; the browser run covers a few dozen.
- The Knockout (5,000x) ending is covered by timeline tests on the golden cap round but was not watched in the browser.
- No scatter fly-to-belt animation and no multiplier-reveal beat; the belt count bumps instead.
- Autoplay is a fixed 25 spins with no settings panel.
- Session wallet and round store are in memory and reset when the server restarts.
- Fonts are stand-ins (Kanit, Barlow) loaded from Google Fonts.
- Dana White host art (`assets/host/`) is AI-drawn from the partner's reference illustration. It needs sign-off from his team, and the licence must cover illustrated likeness, before launch.
- The host is off in the GB preset until compliance confirms whether celebrity rules apply to in-game appearances, not only advertising.
- The buy-screen signature is not in yet: it needs his real signature.
- Voice lines: welcome (on the first tap, the bell rings on "Let's go"), Main Event and Grudge Match intros, Brutal, Savage, the cheque line on GOATED Win and Title Fight over, and Knockout. Rocked has no line. A line does not repeat within 12 s and the music dips while he talks. Checked for timing in the browser, not yet by ear.
- The GOATED Win cheque and Knockout belt were checked in the browser only with edited test rounds; the demo library has no round that big.
- The host pictures end at the hips or thighs. They are placed so the cut sits behind the control bar; full-length redraws are needed if the bar layout changes.
- The reaction pictures (rocked, brutal, savage) are kept in assets-src/host but no longer used: the cheque is shown on every win screen.
- The static demo picks from a finite library of pre-drawn rounds, so its return is not a faithful RTP sample.
