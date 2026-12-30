# Product

## Users and purpose

People save Twitter/X images, videos and GIFs through a desktop Tampermonkey
userscript or an iPhone share sheet shortcut. Both versions convert media
locally. See the [installation guide](README.md) for setup and platform limits.

## iPhone share sheet

- Keep sharing a single public post simple. Resolve repeated links to one
  post ID and only ask for input when the post cannot be determined.
- Save images and animations without a format prompt. For regular video,
  ask once per post whether to save MP4 or GIF.
- Convert the entire eligible video, preserving frame order and timing.
  Reduce dimensions to meet the chosen size. Keep solid backgrounds stable.
- Pass the post ID to the installed script once. Show choices in Shortcuts,
  then resume with a temporary token and the selected option number.
  Keep URLs and media local to the script. Save the completed batch from
  the shared folder to Photos. Cancel without saving a partial batch.

## Desktop GIF editor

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
