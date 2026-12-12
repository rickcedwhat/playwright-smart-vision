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

The tool trace shows the agent opened **all 14 PNGs across seven
candidates** before authoring. It identified **Settings saved** in the
250 ms flow at **4.48 s** and saw the empty area in the **4.72 s** crop.

The frozen test passed **3/3** on the default 1,000 ms preset. It
rejected each control **3/3** at the notification message assertion.
Together with the viewed images, this verifies the crop handoff for
this rerun. The 250 ms result is still a recording observation.
[Guided trial and control results](paired-agents.json)
