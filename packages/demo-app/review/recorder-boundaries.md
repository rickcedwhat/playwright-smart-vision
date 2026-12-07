# Native recorder boundary frames

I used the FAB recorder in Chromium and ran the CRM demo from the stationary
desktop to the populated customer form. These are the first and last frames
decoded from the saved WebM.

**First frame · Desktop**

![First decoded frame showing the static canvas desktop](recorder-first-frame.png)

**Last frame · John Smith's customer form**

![Last decoded frame showing the populated customer form](recorder-last-frame.png)

The last video packet was at **5.206 seconds** and the recording metadata
reported **5.207 seconds** of elapsed time. In the archived failing run from
#144, the first frame already showed CRM and the last frame showed the VIN
results row.

The [Chromium regression tests](../../core/tests/devtools-recording.spec.ts)
decode a static-only capture and a capture with a delayed first redraw and
an immediate stop after the last canvas change. The old recorder produces an
empty static capture and starts the changing capture at the intermediate
frame. The updated recorder captures both endpoints and keeps the static
holds on the timeline.

The paced boundary capture applies to 2D canvases. WebGL uses the browser's
direct stream, and a separate test decodes frames emitted by a default WebGL
context. Its output still depends on application redraws.
