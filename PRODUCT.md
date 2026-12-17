# Product

## Users and purpose

Twitter/X users saving media through a Tampermonkey userscript. The GIF editor
helps choose a short segment visually before local conversion.

## Interaction principles

- Show retained and removed regions using both color and pattern.
- Use one filmstrip timeline with a draggable playhead; avoid an extra preview bar.
- Keep the full source visible on the filmstrip. Constrain the playhead,
  preview time, keyboard steps and accessible slider values to the current
  inclusive In/Out range. Moving the playhead never changes those boundaries.
- Let users change the range with the grips, time inputs or selection drag.
  Default the clip limit to 15 seconds and support 1–120 seconds in both
  Settings and the editor.
- Favor visual detail and smooth motion for social sharing. Keep frame rate
  independent of resolution and verify any explicit file limit before saving.
- Keep playback, frame stepping, In/Out marking and looping accessible by pointer
  and keyboard, with precise time inputs and an always-available cancel action.
- Keep trim movement separate from preview seeking and preserve length when moving
  the selected segment.
- Explain output dimensions, frame rate and optional dithering/tolerant differencing
  in the editor. Persist editor options only when the user confirms.
- Follow the selected English, Japanese, Simplified Chinese or Traditional Chinese
  language throughout GIF controls, errors and file-size choices.
- Preserve GIF duration when merging repeated frames. Confirming the editor
  finalizes the output settings for that export. Honor the specified file limit
  and skip the size picker. Keep the size check for unreviewed results.
