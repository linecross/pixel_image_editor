# Pixel Image Editor

Scale, flip, rotate and split pixel art in your browser. Open [index.html](./index.html)
in a modern browser. No server, installation, or connection is needed. Images
stay on your device.

Try the [hosted editor](https://linecross.github.io/pixel_image_editor/).

## Usage

1. Drop one or more PNG or GIF files onto the page, or choose **Select images**.
2. Select a filename to compare the original with the live preview. Use **−**
   and **+** under **Comparison** to zoom both panes from 100% to 1600%.
   Zoom does not change the image or tile sizes in downloads.
3. Choose a scale, flips, and rotation under **Batch Edit**. These settings
   apply to every file, including every frame of animated GIFs. Turn on
   **Split image** to cut the edited image into tiles.
4. Choose **Save** for the selected file or **Save All** for a ZIP archive.
   With splitting on, both buttons download ZIP archives of tiles.
5. Remove a file with its **X** button, or use **Clear All** to empty the list
   and reset the edits and zoom.

Edits flip on the original axes, then rotate clockwise, then scale with
nearest-neighbor sampling. Both panes label the actual pixel dimensions
and can scroll when the display is larger than the pane. GIF edits retain
the animation, including frame timing, transparency and loop count. Edited
PNG exports are still images; use GIF for animated edits.

### Splitting

The blue preview grid shows the cuts after flipping, rotating, and scaling.
Splitting starts off. The default tile size is 48 × 48 with offsets of 0 and
**Fixed Size** off. Offsets are measured in edited-image pixels. A positive
offset skips pixels before the first cut; a negative offset starts the grid
before the image. Only tiles that overlap the image are exported.

With X- and Y-offsets of 4 and 48 × 48 tiles, a 196 × 196 image produces
four columns and four rows. A 200 × 196 image adds a fifth column of 4 × 48
tiles. **Fixed Size** pads partial tiles with transparency. For example, to
center a 24 × 24 image in a 48 × 48 tile, use offsets of −12 on both axes with
**Fixed Size** on.

Tiles retain the original extension, with row and column names such as
`sprite_1_2.png` (row 1, column 2, counting from the first exported tile).
GIF tiles remain animated. If there are too many tiles for one ZIP, use larger
tiles or save fewer images at once.

Edited exports are limited to 8192 pixels per side and 16,777,216 pixels
total per image. Without splitting, downloads retain the original filenames
and extensions.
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
