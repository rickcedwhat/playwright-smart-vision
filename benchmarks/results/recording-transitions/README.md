# Recording transition pass

The tool scanned all **1,000 decoded frames** of the 25 fps CRM recording and
flagged **34 candidate changes**. One local change shows the Save button enter
its loading state at **24.64 s**. The next change at **25.64 s** shows Save
disabled again.

<p>
<img src="save-before.png" alt="24.60 seconds: enabled Save" width="176">
<img src="saving.png" alt="24.64 seconds: Saving…" width="176">
<img src="save-after.png" alt="25.64 seconds: disabled Save" width="176">
</p>

A separate 60 fps fixture kept the first frame of each **50, 100, 250, and
1,000 ms** visual hold and ignored an isolated one-pixel caret. Another fixture
verified that a half-second gap in the source timestamps stays visible in the
output.

These are visual candidates. I verified the CRM button labels from the exported crops. This slice has
no fresh-agent measurement of authoring coverage.
