# Pixel Image Editor

Scale, flip and rotate pixel art in your browser. Open [index.html](./index.html)
in a modern browser. No server, installation, or connection is needed. Images
stay on your device.

Try the [hosted editor](https://linecross.github.io/pixel_image_editor/).

## Usage

1. Drop one or more PNG or GIF files onto the page, or choose **Select images**.
2. Select a filename to compare the original with the live preview.
3. Choose a scale, flips, and rotation under **Batch Edit**. These settings
   apply to every file, including every frame of animated GIFs.
4. Choose **Save** for the selected file or **Save All** for a ZIP archive.
5. Remove a file with its **X** button, or use **Clear All** to empty the list
   and reset the edits.

Edits flip on the original axes, then rotate clockwise, then scale with
nearest-neighbor sampling. Both panes show actual pixel sizes and can scroll
when the images are larger than the panes. GIF edits retain the animation,
including frame timing, transparency and loop count. Edited PNG exports are
still images; use GIF for animated edits.

Edited exports are limited to 8192 pixels per side and 16,777,216 pixels
total per image. Downloads retain the original filenames and extensions.
When filenames conflict, **Save All** places those files in numbered ZIP
subfolders rather than renaming or overwriting them.

The interface defaults to English unless the browser prefers Traditional
Chinese. **Clear All** keeps the selected language.

## Development

The editor uses vanilla JavaScript, plain CSS and a local codec bundle.
The bundle and [third-party licenses](./vendor/LICENSES.txt) ship with the page.
GitHub Pages serves the static site from the root of the `gh-pages` branch.

To rebuild the bundle and run the offline browser tests:

```text
npm ci
npm run build
npm test
```

Tests use installed Microsoft Edge on Windows. On other platforms, run
`npx playwright install chromium` before testing.
