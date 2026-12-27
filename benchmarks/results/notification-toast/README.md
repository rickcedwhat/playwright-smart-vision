# Brief canvas toast benchmark

Open **UI Strats → Notifications** and click **Save settings**. The page
offers 1,000, 250, 100 and 50 ms presets.

![The short notification as it appeared in the agent's recording](recorded-toast.png)

[Compare live variant polling](#live-variant-polling) · [Cross-browser retry experiment](#does-faster-polling-help-across-browsers).

[Fresh agent on the 250 ms preset](short-toast/README.md)

## Where did the toast go?

[Reproduce the comparison](../../README.md#replay-retry-screenshots-through-the-recording-scanner) · [All measurements](handoff.csv)

The same **Save settings** click can leave three very different traces.
These are actual scanner crops from the 50 ms success trial and a
wrong-message control.

| Before Save | Saved | Failed |
| --- | --- | --- |
| ![Empty notification area](handoff-before.png) | ![Settings saved](handoff-saved.png) | ![Settings failed](handoff-failed.png) |

**Capture.** Of 260 positive searches, 189 captured the saved toast. In
the other 71, the scanner had no saved frame to work with. For example,
with the 50 ms preset and a 25 ms trigger offset, the default schedule
missed it. The frame-assisted search exported the saved crop 67 ms after
its first screenshot completed.

**Discovery.** All 189 captured successes appeared in scanner crops.
These searches stop at a match, so the saved frame is typically the last
frame. This measures whether the handoff lost evidence. It cannot predict
recall on arbitrary recordings or prove an agent inspected a crop.

**Recognition.** All four schedules accepted the wrong message with the
whole-toast template at 0.70. The independent pixel check rejected all four.
The four absent and four wrong-location searches stayed negative. Use a
named live OCR read for wording in a real test, as shown below.

```ts
await notifications.element('saveSettings').click();
await notifications.element('saveFeedback').toHaveText('Settings saved', { timeout: 1500 });
```

### What changed with the schedule?

Five offsets per cell, one Chromium 153.0.8010.12 run. The search started
before the click. The last column skips duplicate PNGs and wakes on a
canvas frame or a 150 ms fallback, whichever comes first.

| Surface and duration | 150 ms | 40 ms | 150 ms with deduplication | Frame + fallback |
| --- | ---: | ---: | ---: | ---: |
| Demo canvas, 50 ms | 1/5 | 4/5 | 1/5 | 5/5 |
| WebGL2, 50 ms | 1/5 | 4/5 | 1/5 | 5/5 |
| Video drawn to canvas, 50 ms | 1/5 | 5/5 | 1/5 | 5/5 |
| Cross-origin canvas, 50 ms | 1/5 | 5/5 | 1/5 | 1/5 |
| Demo with unrelated animation, 100 ms | 2/5 | 5/5 | 2/5 | 5/5 |

At 250 ms every schedule caught all five offsets on all four surfaces.
The cross-origin image made the canvas unreadable to `captureStream()`.
Page screenshots still worked. The video replay used two local MediaStream
frames with no remote desktop transport or network jitter. A navigation
check stopped the observer track on page hide. Opening another tab left
the fixture reporting `visible`, so hidden-tab behavior remains unverified.

**Keep the default.** On the idle no-toast control, deduplication reduced
five searches to one without improving short-toast coverage. During unrelated
animation it skipped just one of 16 screenshots. Frame wakeups helped on
supported surfaces but could not replace a timer. Keep per-call variant
polling for known brief states and avoid a global faster default. The
[agent trial](short-toast/README.md) is separate from this scripted comparison.

## Live Playwright checks

- **Immediate capture:** a whole-toast template and OCR below the
  `Notification area` landmark each passed 3/3 at every preset, both when
  started immediately after the click and when started concurrently with it.
- **Delayed capture:** after a 150 ms wait, both methods caught the 250 and
  1,000 ms toasts and missed the 50 and 100 ms ones. The first captured
  images for those misses had no toast pixels.
- **False passes:** the whole-toast template accepted `Settings failed`.
  Unscoped OCR accepted a stationary `Settings saved` outside the toast area
  with no toast present. Scoped OCR rejected both controls and the
  missing-toast control.

The fixture records when the app paints and clears the toast. The measured
50 ms state lasted 50–51 ms. Each screenshot records whether it contained
toast pixels. See the [63 runtime observations](runtime.json) for individual
capture timings. These are results from one Chromium environment.

## Fresh-agent exercise

The agent got the [recording](../../notifications/toast-flow.mp4), unlabeled
transition crops, and installed PSV. It identified the brief 250 ms toast at
4.48 s and reported its disappearance by 4.72 s. It authored a default-duration
test with a bounded live OCR region anchored to `Notification area`. The test
checks the message `Settings saved` and uses live visual targets to open the
fixture and click Save settings.

This was one unassisted authoring run with crops. It verifies discovery in
that setup, and the authored test covers the 1,000 ms preset. The short
duration assertions above came from the separate runtime benchmark.

The frozen test passed **3/3** on the normal app and failed **3/3 each** when
the toast was missing, its message changed, or the same text appeared
outside the notification area. All nine failures were at the expected text
assertion. The wrong-message run reported an empty final read after the toast
expired. See the [independent replay results](agent.json).

See the [paired follow-up](paired-agents.md) for a fresh recording-only run
and a matched run with transition crops.

## Can a different retry schedule catch a brief toast? (#287)

[Reproduction instructions](../../README.md#retry-timing-experiment-287).
Three local Chromium runs, each with five click offsets per positive case.
The search started before the click. Each cell counts accepted screenshots
that also contained the exact saved message in the notification area.

| Toast | 150 ms | 40 ms | 150 ms, skip repeats | Frame signal, skip repeats |
| --- | ---: | ---: | ---: | ---: |
| 50 ms | 3/15 | 12/15 | 3/15 | 15/15 |
| 100 ms | 6/15 | 15/15 | 6/15 | 15/15 |
| 250 ms | 15/15 | 15/15 | 15/15 | 15/15 |
| 100 ms with unrelated animation | 6/15 | 15/15 | 6/15 | 15/15 |

In the final no-toast trial, 40 ms polling ran nine template searches versus
four at 150 ms. Both schedules that skipped identical screenshots ran one.
All four methods rejected the missing and duplicate-text controls but
**accepted the wrong message** in all three runs. The whole-toast match for
*Settings failed* scored 0.828 against the *Settings saved* image (cutoff
0.70). Use scoped text when the wording matters.

The signal merits more testing. This sample covers one seeded canvas in
Chromium. Even the 40 ms schedule varied from 3/5 to 5/5 on the shortest
toast. Keep the current defaults while testing other surfaces and engines.

## Where the frame signal stops helping (#287)

[How to repeat the surface experiment](../../README.md#same-pixels-on-different-surfaces-287).
One Chromium run, with a 100 ms toast triggered at five different offsets.
The same screenshots supplied the before and after pixels on every surface.
The numbers are exact toast sightings accepted by the matcher.

| Target surface | Poll 150 ms | First canvas, 350 ms fallback | All canvases, 350 ms fallback | All canvases, 150 ms fallback |
| --- | ---: | ---: | ---: | ---: |
| First canvas | 2/5 | 5/5 | 5/5 | 5/5 |
| Second canvas | 2/5 | 0/5 | 5/5 | 5/5 |
| Image overlay | 2/5 | 0/5 | 0/5 | 2/5 |
| Replaced canvas | 2/5 | 0/5 | 0/5 | 2/5 |
| API missing | 2/5 | 0/5 | 0/5 | 2/5 |
| Capture blocked | 2/5 | 0/5 | 0/5 | 2/5 |

The second canvas only helped when observed. An image overlay never needed
to redraw a canvas. At the 175 ms trigger offset, the next screenshot with
a 350 ms fallback came after the overlay disappeared. The 150 ms fallback
caught it. The click offsets deliberately stress the gap between captures.
These counts do not estimate population success rates.

All 24 longer controls (500 ms) passed and all four no-toast controls stayed
negative. Missing and blocked capture were simulated. The experiment only
subscribes at the start of each search. A canvas created later can be missed.

**Recommendation.** Keep periodic screenshots at the existing cadence.
Experiment with canvas frames as extra wakeups. Measure the cost of watching
many canvases, replacement detection, navigation and real cross-browser
support before exposing a public option.

## Which assertion distinguishes saved from failed?

[Run the assertion comparison](../../README.md#does-the-toast-say-the-right-thing).
A single Chromium run with 120 trials. Each method had 12 chances per
message across four durations and three schedules. The variant method
used references for both outcomes. Appearance and visibility had only
the success PNG. Scoped OCR used a landmark above the notification.

| Check | Saved accepted / 12 | Failed accepted / 12 | Failed rejected after seeing it | Failed missed |
| --- | ---: | ---: | ---: | ---: |
| Visible | 11 | 11 | 0 | 1 |
| Variant | 9 | 0 | 9 | 3 |
| Appearance | 11 | 0 | 11 | 1 |
| Scoped OCR | 7 | 0 | 8 | 4 |
| Visible then OCR | 6 | 0 | 6 | 6 |

A missed failure says nothing about recognition quality. The message
must be present in the deciding screenshot to count as rejected. A
separate visibility assertion before OCR can lose that screenshot.

In the immediate 50 ms success case, visibility captured the right
message. The next screenshot for OCR started 137 ms later and the
toast was gone. Use scoped text directly when wording matters, or use
a state with confirmed examples of each outcome. A strict appearance
works for stable rendering. Visibility alone cannot prove the message.

Timing is illustrative. The two retry scenarios begin with a blank miss
and trigger 75 ms later. A fast retry can sample the blank screen again
and spend the visible window processing it. These counts are not expected
success rates for other applications.

## What does it cost to follow new canvases?

[Run the 93-search experiment](../../README.md#cost-of-following-canvas-replacements-287).
One Chromium run. All schedules started with a screenshot, skipped matching
duplicate PNGs and retained the 150 ms timer. Watch subscribed to canvases
present at startup. Follow also subscribed to replacements and requested
a screenshot on a canvas tree change.

| 100 ms toast on the replacement | Timer | Watch | Follow |
| --- | ---: | ---: | ---: |
| Already painted | 3/5 | 2/5 | 5/5 |
| Painted 60 ms later | 3/5 | 4/5 | 5/5 |
| No toast (false accepts) | 0/3 | 0/3 | 0/3 |

For the cost comparison, the toast never appeared. Charts either stayed
still or redrew every 40 ms. Each cell below is a mean over three 700 ms
searches. Node CPU covers the search loop. Renderer task time includes
registration and cleanup, excludes GPU work and is separate from Node CPU.

| Canvases | Schedule | Idle shots | Moving shots | Moving Node CPU | Moving renderer tasks | Moving setup | Moving teardown |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | Timer | 4.7 | 4.3 | 219 ms | 7.9 ms | 0.0 ms | 0.0 ms |
| 1 | Watch | 5.0 | 15.0 | 606 ms | 27.4 ms | 0.9 ms | 1.3 ms |
| 1 | Follow | 4.7 | 15.0 | 608 ms | 25.6 ms | 0.7 ms | 1.2 ms |
| 4 | Timer | 5.0 | 4.3 | 211 ms | 8.5 ms | 0.0 ms | 0.0 ms |
| 4 | Watch | 4.7 | 14.0 | 505 ms | 29.5 ms | 1.0 ms | 1.4 ms |
| 4 | Follow | 4.7 | 14.7 | 512 ms | 27.0 ms | 0.9 ms | 1.4 ms |
| 12 | Timer | 4.7 | 4.0 | 197 ms | 8.6 ms | 0.0 ms | 0.0 ms |
| 12 | Watch | 4.3 | 14.7 | 538 ms | 35.5 ms | 1.8 ms | 1.9 ms |
| 12 | Follow | 4.0 | 14.3 | 566 ms | 36.0 ms | 1.0 ms | 2.8 ms |

Following replacements helped find the brief toast. Unrelated animation
also woke the search repeatedly. Even one moving chart was enough to
increase the screenshot count. Keep the timer as the default. Before
exposing an optional signal, test whether limiting screenshot frequency
keeps the short-toast benefit. These small, synchronized charts do not
establish a safe limit for real video or remote desktops.

## Can we limit extra screenshots without losing short toasts?

The 100 ms gap cut screenshots from 15.0 to 7.0 per busy miss. It caught 18/32 of the 50 ms toasts, compared with 32/32 without a limit. A 75 ms gap caught 30/32.

[Reproduce the experiment](../../README.md#limit-extra-screenshots-during-animation-287).
Two local Chromium runs of 256 searches each. All four schedules skip
matching identical PNGs and keep the 150 ms timer. The last three also
react to canvas frames and replacements. The gap is measured between
screenshot starts.

| Schedule | Shots per busy miss | Node CPU per busy miss | 50 ms | 100 ms | 250 ms | After swap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Timer | 4.1 | 220 ms | 11/32 | 17/32 | 32/32 | 8/16 |
| No limit | 15.0 | 574 ms | 32/32 | 32/32 | 32/32 | 16/16 |
| 75 ms | 10.0 | 449 ms | 30/32 | 32/32 | 32/32 | 16/16 |
| 100 ms | 7.0 | 321 ms | 18/32 | 32/32 | 32/32 | 16/16 |

Shots and CPU are means over eight 700 ms searches per schedule with
eleven animated charts and no toast. CPU excludes the browser. Each
duration combines 16 quiet and 16 animated searches. After swap counts
a separate 100 ms toast painted 60 ms after replacing the main canvas.
Every accepted screenshot contained the exact message crop. No false
positives in 64 no-toast searches.

Keep the current polling default. A fixed gap can hide the whole toast
between screenshots. Next, test whether ignoring unrelated chart activity
can save work while still reacting immediately to the first change on a
quiet canvas. These timings depend on local capture and matching speed.

## Does tracking each canvas separately help?

[Reproduce the 160 searches](../../README.md#per-canvas-wakeups-287).
The same eleven charts redraw every 40 ms, either on their own canvases
or directly on the application canvas. Per-canvas means the first frame
from each source can wake the search. Subsequent frames can wake it only
after 100 ms of silence from that source. All schedules keep the 150 ms
timer and skip matching duplicate PNGs.

| Layout | Schedule | Shots per miss | Node CPU per miss | 50 ms | 100 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Separate | Timer | 4.5 | 231 ms | 3/8 | 5/8 |
| Shared | Timer | 4.0 | 157 ms | 1/8 | 4/8 |
| Separate | No limit | 14.8 | 626 ms | 8/8 | 8/8 |
| Shared | No limit | 14.5 | 557 ms | 8/8 | 8/8 |
| Separate | Global 100 ms | 7.0 | 356 ms | 3/8 | 8/8 |
| Shared | Global 100 ms | 7.0 | 293 ms | 4/8 | 8/8 |
| Separate | Per canvas | 5.0 | 255 ms | 8/8 | 8/8 |
| Shared | Per canvas | 5.0 | 221 ms | 3/8 | 5/8 |

One local Chromium run. Costs average four 700 ms misses per cell.
All 32 no-toast controls stayed negative. On separate canvases the rule
caught every toast while taking about a third as many screenshots as
uncapped signals. When the chart and toast shared a canvas, the chart
kept resetting the quiet period and the search missed short messages.
Keep polling as the default and leave this rule in the benchmark. A
single drawing surface models one aspect of remote desktops only.

## Does faster polling help across browsers?

**For a brief state, start the assertion immediately.** If the message
matters, check it directly. A separate visibility check can spend the
entire visible window on the first screenshot.

![The Settings saved toast in Notifications](recorded-toast.png)

```ts
// Current API. "area" is the Notification area heading.
await notifications.below('area').toContainText('Settings saved', { timeout: 1000 });
```

[Reproduce the scheduling experiment](../../README.md#cross-browser-notification-retries-287).
We deliberately started looking *before* clicking Save settings. The
benchmark matched the full toast image at 0.70 and independently compared
every pixel in the message crop. The snippet above is advice based on
[the separate assertion comparison](#which-assertion-distinguishes-saved-from-failed).
The timing numbers below measure template matching, not OCR.

One local run in headless Chromium 153, Firefox 155 and WebKit 26.6.
Each cell counts exact catches at five click offsets in each of the
three engines. The busy case redraws unrelated pixels every 40 ms.

| Schedule | 50 ms | 100 ms | 250 ms | Busy 100 ms |
| --- | ---: | ---: | ---: | ---: |
| Pause 150 ms | 3/15 | 6/15 | 15/15 | 6/15 |
| Pause 40 ms | 13/15 | 15/15 | 15/15 | 15/15 |
| Pause 150 ms, skip identical misses | 2/15 | 6/15 | 15/15 | 6/15 |
| Frame wake, 150 ms fallback, skip identical misses | 15/15 | 15/15 | 15/15 | 15/15 |

The two 40 ms misses were in Firefox. The shortest toast lasted an
average of 49–56 ms across engines when sampled on animation frames.
Of the 60 exact catches in the last row, 59 came from frame-triggered
screenshots and one from the timer. All 69 subscriptions stopped.

**Catching the wrong message is still a failure.** All 12 wrong-message
searches accepted *Settings failed* against the *Settings saved* template.
The pixel check excluded those from catches. All 24 absent and duplicate-text
controls were rejected.

### What happens while nothing changes?

One 700 ms no-toast search per engine. Counts are totals. Times are means
per search. CPU measures Node during the search, excluding browser costs.
Wall time includes observer setup and teardown.

| Schedule | Screenshots | Duplicate PNGs | Template searches | CPU | Wall |
| --- | ---: | ---: | ---: | ---: | ---: |
| 150 ms | 13 | 10 | 13 | 200 ms | 713 ms |
| 40 ms | 29 | 26 | 29 | 441 ms | 735 ms |
| 150 ms, skip repeats | 14 | 11 | 3 | 82 ms | 706 ms |
| Frame + fallback | 16 | 13 | 3 | 71 ms | 707 ms |

A 40 ms pause produced mean screenshot intervals of **77–86 ms**.
Capture and matching took time too. Node RSS changes ranged from
roughly −12 to +12 MiB. Three idle trials and garbage collection make
small CPU and memory differences inconclusive.

## Live variant polling

**Use a shorter pause for a specific state you expect to disappear.**
Keep the 150 ms default elsewhere. The earlier experiment scheduled
screenshots externally. Here the actual assertion owns the retry loop.

```ts
// The toast has separate saved and failed reference images.
await toast.toHaveVariant('saved', { timeout: 700, pollInterval: 40 });
```

Two Chromium runs started the assertion before **Save settings**, with
five click offsets per short preset. Each successful screenshot had to
match the saved toast pixels independently. [Raw trials](variant-polling.jsonl)
include screenshot request times, crop labels and elapsed time.

| Toast duration | Default pause (150 ms) | Short pause (40 ms) |
| --- | --- | --- |
| 250 ms | 10/10 | 10/10 |
| 100 ms | 3/10 | 8/10 |
| 50 ms | 1/10 | 2/10 |

At 100 ms the faster check caught 5/5 in one run and 3/5 in the other.
The median gap between screenshot requests fell from 261 to 150 ms.
A 40 ms pause still leaves time for capture and matching. Neither schedule
reliably saw a 50 ms toast. These are local observations across offsets,
not detection probabilities.

Both schedules accepted the 1,000 ms success and rejected the wrong
message, missing notification and duplicate text elsewhere in both runs.
The wrong message appeared in captured pixels in all four rejection trials.
Each no-toast wait took five screenshots instead of three with faster polling.
Across all 38 trials per setting, screenshot count rose from 96 to 121.

[Run this comparison](../../README.md#compare-live-variant-polling).
These measurements use a handwritten test. See the [agent evidence](paired-agents.md#which-duration-did-the-test-actually-verify)
for what the recording-based test covered.

Keep frame signals experimental. A single canvas here was reliable, while
[earlier multi-canvas trials](#does-tracking-each-canvas-separately-help)
showed a tradeoff between extra captures and missed states. Navigation,
hidden tabs, WebGL and real remote video still need coverage. Limit any
deduplication experiment to consecutive identical screenshots in one
unchanged, deterministic template lookup. Re-evaluate after a handler or
configuration change. Keep the latest screenshot for failures. Avoid
caching OCR, custom matchers or time-dependent decisions.
