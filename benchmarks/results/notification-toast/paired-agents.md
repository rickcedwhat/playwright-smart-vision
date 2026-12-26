# Can an agent discover a brief canvas toast from the recording?

The recording-only agent identified the 250 ms flash. The agent with
transition crops recognized the shorter preset and left the flash itself
unverified. Both wrote a working assertion for the default-duration toast.

## What they saw in the recording

The clip shows **Save settings** at the default 1,000 ms duration, then a
second save at 250 ms. The second toast appears at **4.48 s** and is gone
by **4.72 s**.

<p>
<img src="before-toast.png" alt="4.44 s: the notification area is empty" width="300">
<img src="recorded-toast.png" alt="4.48 s: Settings saved appears in a green toast" width="300">
</p>

- **Recording only** made a 5 fps montage and explicitly reported the
  shorter **Settings saved** flash 31 seconds into authoring.
- **With transition crops** read the timeline and made a 2 fps montage,
  then cited the empty frame at 4.8 s in its report. The transcript shows no
  use of the scanner PNG for the toast itself. It noted the 250 ms preset
  and left the message in that brief state unverified.

Both agents were asked to test the **default** duration. Their tests used
visual clicks and region-bounded OCR. The recording-only test asserted
the notification area directly. The assisted test froze a screenshot
after clicking and used an alternate-capture target to read that frame.

```ts
// Recording only, following the visual Save click
await notifications.element('notificationArea')
  .toHaveValue('Settings saved', { timeout: 1500 });
```

```ts
// With crops, following the visual Save click and screenshot
const read = await validateRead({
  storageRoot: './submission/screens',
  screen: 'notifications',
  element: 'savedMessage',
  screenshot,
  expected: 'Settings saved',
});
expect(read.status).toBe('read');
expect(read.value).toBe('Settings saved');
```


## What the submitted tests caught

Both frozen tests passed **3/3** on the normal app. Each rejected all
three controls **3/3** at its notification assertion.

- **Missing toast.** The Save action still runs and the notification area
  stays empty.
- **Wrong message.** The toast appears in the same place and reads
  **Settings failed**. The screenshot-based test reported that exact
  wrong value. The direct assertion’s final read was empty.
- **Duplicate text.** The toast is suppressed and **Settings saved**
  appears elsewhere on the canvas. Both tests rejected the distractor.

One fresh Codex agent per arm received identical recording, package,
instructions, and 15-minute authoring budget. The assisted arm also received
seven sets of unlabeled transition evidence. Authoring took about **3:45**
and **8:47**, respectively. The assisted agent spent part of its run repairing
a Save template whose box came from a different window position. These
results describe one pair. Supplying crops did not ensure the agent opened the
relevant image.

The first verifier pass treated Apply’s changing timestamp as an asset
difference. The corrected verifier regraded the same frozen submissions and
controls, ignoring only that metadata in the generated index. All authored
screens passed the round-trip checks. [Trial IDs and assertion results](paired-agents.json)

## Follow-up with explicit crop review

The original pair used the same prompt for both agents. In a separate
fresh assisted run, the task asked the agent to open the flagged before,
peak, and after PNGs and cite the files and timestamps in its report. It
received the same recording, crops, library, app, model, and time budget.

### Which duration did the test actually verify?

The agent recognized the **250 ms** toast in the recording. Its test ran
the **1,000 ms** preset. We regraded the [saved trial evidence](paired-agents.json)
and rescanned the [original clip](../../notifications/toast-flow.mp4).
The recording and regenerated evidence hashes matched the guided run.

| Step | Evidence | Result |
| --- | --- | --- |
| Scanner | `transitions.json` events 6 and 7 across 157 source frames | The 250 ms preset produced a local change at 4.48 s and another at 4.72 s. |
| Inspection | `observations.guided-crops.viewedImages` | All 14 crops were opened, including frames 112 and 118. |
| Identification | [Before](before-toast.png), [message](recorded-toast.png) and the guided observation | The agent identified *Settings saved* at 4.48 s and its disappearance at 4.72 s. |
| Runtime | `arms.guided-crops.runs` | 1,000 ms passed 3/3. The 250 ms preset was never exercised by this test. |

Missing, wrong-message and wrong-location controls each failed 3/3 at the
message assertion. All nine final reads were empty. We cannot tell from
those errors whether the agent's test ever read *Settings failed*.
The [separate variant experiment](README.md#live-variant-polling) uses a
handwritten check and gives no additional runtime credit to the agent.

## Follow-up requiring 250 ms at runtime

[Compare all four trace frames and the generated test](short-toast/README.md).
A fresh agent exercised the short preset. The same test rejected all nine
negative runs, but its string assertion allowed extra text.
