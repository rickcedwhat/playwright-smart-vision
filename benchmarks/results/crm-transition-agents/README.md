# Does transition evidence help a fresh agent test Saving?

**Both agents wrote tests that caught the missing Saving state.** Each
submission passed **3/3** independent runs against the normal app and failed
**3/3** against the control at its transient Save variant assertion.

- **Recording only** expected the observed `saving` variant within 1.5 seconds.
- **With transition crops** expected the observed `loading` variant within one second.

The controls reported `enabled` or `disabled` instead of the expected
transient variant. The verifier confirmed each replay used its frozen
submission. All three
authored screens in each submission passed validation and Apply round-trips.

Two fresh agents got the same CRM recording, PSV build, task, and time budget.
One also got the scanner’s timestamped crops for all 34 candidate changes.
The instructions didn’t name the transient button label or tell either agent
how often to sample the recording.

The crops surfaced the transient state earlier in this pair. The assisted
agent opened the timeline and crops and described the sequence **56 seconds**
after the trial started. The recording-only agent first described it at
**3 minutes 8 seconds**, after exercising Save live. These are the first
explicit observations in the transcripts. Total authoring took **6:55 with
crops** and **5:35 without**.

The negative control hides only the interim button appearance. It preserves
the one-second wait and disabled Save state after completion.

<p>
<img src="saving.png" alt="Normal app: the button reads Saving during the wait" width="171">
<img src="no-saving.png" alt="Negative control: the button still reads Save during the same wait" width="171">
</p>

The crops helped the agent recognize the state earlier in this pair. Both
agents shipped a working assertion, and the run with crops took longer
overall. With one fresh agent per condition, these timings describe this
trial. Setup retries were excluded. See the [independent replay results](results.json)
for the exact failure messages and trial IDs.
