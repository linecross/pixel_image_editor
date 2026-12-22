"use strict";

const PixelImages = (() => {
  const { parse, buildStream, gifSchema, decompressFrame, GifWriter, zipSync } = PixelImageLibs;
  const defaults = Object.freeze({ scale: 1, flipX: false, flipY: false, rotation: 0 });
  const splitDefaults = Object.freeze({ width: 48, height: 48, fixed: false, x: 0, y: 0 });
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const maxSide = 8192;
  const maxPixels = 16_777_216;
  const maxZipEntries = 65_534; // 0xffff is the ZIP64 sentinel.

  class ImageError extends Error {
    constructor(key) {
      super(key);
      this.key = key;
    }
  }

  async function loadImage(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  }

  async function loadEntry(file) {
    const extension = file.name.match(/\.(png|gif)$/i)?.[1].toLowerCase();
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const signature = String.fromCharCode(...header.subarray(0, 6));
    const isPng = pngSignature.every((byte, i) => byte === header[i]);
    const isGif = signature === "GIF87a" || signature === "GIF89a";
    if (!((extension === "png" && isPng) || (extension === "gif" && isGif))
      || /[\\/\0]/.test(file.name)) {
      throw new ImageError("invalidType");
    }

    const url = URL.createObjectURL(file);
    try {
      const { naturalWidth: width, naturalHeight: height } = await loadImage(url);
      if (!width || !height) throw new ImageError("cannotOpen");
      return { file, extension, url, width, height };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
  }

  function geometry(width, height, { scale, flipX, flipY, rotation }) {
    const cos = [1, 0, -1, 0][rotation / 90];
    const sin = [0, 1, 0, -1][rotation / 90];
    const sx = flipX ? -scale : scale;
    const sy = flipY ? -scale : scale;
    const a = cos * sx;
    const b = sin * sx;
    const c = -sin * sy;
    const d = cos * sy;
    const e = -Math.min(0, a * width) - Math.min(0, c * height);
    const f = -Math.min(0, b * width) - Math.min(0, d * height);
    return {
      matrix: [a, b, c, d, e, f],
      width: Math.abs(a) * width + Math.abs(c) * height,
      height: Math.abs(b) * width + Math.abs(d) * height,
    };
  }

  function checkSize({ width, height }) {
    if (width > maxSide || height > maxSide || width * height > maxPixels) {
      throw new ImageError("tooLarge");
    }
  }

  function splitGrid({ width, height }, { width: tileWidth, height: tileHeight, fixed, x, y }) {
    if (![tileWidth, tileHeight].every((size) => Number.isInteger(size) && size >= 1 && size <= maxSide)
      || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
      throw new ImageError("invalidSplit");
    }
    if (fixed) checkSize({ width: tileWidth, height: tileHeight });
    if (x >= width || y >= height) throw new ImageError("splitOutside");

    // Skip fully transparent leading cells without shifting the grid.
    if (x < 0) x %= tileWidth;
    if (y < 0) y %= tileHeight;
    const columns = Math.ceil((width - x) / tileWidth);
    const rows = Math.ceil((height - y) / tileHeight);
    return {
      x, y, columns, rows, tileWidth, tileHeight,
      left: fixed ? x : Math.max(0, x),
      top: fixed ? y : Math.max(0, y),
      right: fixed ? x + columns * tileWidth : width,
      bottom: fixed ? y + rows * tileHeight : height,
    };
  }

  async function renderPng(entry, transform, tiles) {
    const image = await loadImage(entry.url);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot initialize the image canvas.");
    const [a, b, c, d, e, f] = transform.matrix;
    const images = [];
    for (const { x = 0, y = 0, width, height } of tiles) {
      canvas.width = width;
      canvas.height = height;
      context.imageSmoothingEnabled = false;
      context.setTransform(a, b, c, d, e - x, f - y);
      context.drawImage(image, 0, 0);
      images.push(await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Cannot encode PNG."));
        }, "image/png");
      }));
    }
    return images;
  }

  function paletteColors(palette) {
    return palette.map(([red, green, blue]) => (red << 16) | (green << 8) | blue);
  }

  function transformIndices(source, width, height, transform, scale) {
    const [a, b, c, d, e, f] = transform.matrix;
    const stride = transform.width;
    const pixels = new Uint8Array(stride * transform.height);
    const x0 = e + Math.min(0, a, c);
    const y0 = f + Math.min(0, b, d);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const index = source[y * width + x];
        const start = (b * x + d * y + y0) * stride + a * x + c * y + x0;
        if (scale === 1) {
          pixels[start] = index;
        } else {
          for (let dy = 0; dy < scale; dy++) {
            const row = start + dy * stride;
            pixels.fill(index, row, row + scale);
          }
        }
      }
    }
    return pixels;
  }

  function gifTarget(tile, settings) {
    const buffer = [];
    const writer = new GifWriter(buffer, tile.width, tile.height, settings);
    const parts = [];
    function flush() {
      parts.push(Uint8Array.from(buffer));
      buffer.length = 0;
      writer.setOutputBufferPosition(0);
    }
    return { tile, writer, parts, flush };
  }

  const emptyGifPixel = Uint8Array.of(0);

  function writeGifTile({ tile, writer, flush }, x, y, { width, height }, pixels, settings) {
    const left = Math.max(x, tile.x);
    const top = Math.max(y, tile.y);
    const clippedWidth = Math.min(x + width, tile.x + tile.width) - left;
    const clippedHeight = Math.min(y + height, tile.y + tile.height) - top;
    if (clippedWidth <= 0 || clippedHeight <= 0) {
      // Even a frame outside this tile must contribute its original delay.
      writer.addFrame(0, 0, 1, 1, emptyGifPixel, {
        palette: [0, 0], delay: settings.delay, disposal: 1, transparent: 0,
      });
    } else {
      if (clippedWidth !== width || clippedHeight !== height) {
        const crop = new Uint8Array(clippedWidth * clippedHeight);
        for (let row = 0; row < clippedHeight; row++) {
          const start = (top - y + row) * width + left - x;
          crop.set(pixels.subarray(start, start + clippedWidth), row * clippedWidth);
        }
        pixels = crop;
      }
      writer.addFrame(left - tile.x, top - tile.y, clippedWidth, clippedHeight, pixels, settings);
    }
    flush();
  }

  async function renderGif(file, options, tiles) {
    const stream = buildStream(new Uint8Array(await file.arrayBuffer()));
    const gif = parse(stream, gifSchema);
    // The parser can stop at an invalid block instead of throwing.
    if (stream.data[stream.pos] !== 0x3b) throw new Error("GIF parsing stopped before the trailer.");
    const { width, height, backgroundColorIndex } = gif.lsd;
    const transform = geometry(width, height, options);
    checkSize(transform);

    const settings = {};
    if (gif.gct) {
      settings.palette = paletteColors(gif.gct);
      if (backgroundColorIndex) settings.background = backgroundColorIndex;
    }
    const loop = gif.frames.map((frame) => frame.application).find((app) =>
      (app?.id === "NETSCAPE2.0" || app?.id === "ANIMEXTS1.0")
      && app.blocks.length >= 3 && app.blocks[0] === 1);
    if (loop) settings.loop = loop.blocks[1] | (loop.blocks[2] << 8);

    const targets = (tiles ?? [{ x: 0, y: 0, width: transform.width, height: transform.height }])
      .map((tile) => gifTarget(tile, settings));
    const [a, b, c, d, e, f] = transform.matrix;
    let control;
    let frameCount = 0;
    let lastYield = performance.now();
    for (const frame of gif.frames) {
      if (frame.gce) control = frame.gce;
      if (frame.image) {
        const area = frame.image.descriptor;
        if (!width || !height || !area.width || !area.height
          || area.left + area.width > width || area.top + area.height > height
          || !(frame.image.lct || gif.gct)
          || frame.image.data.minCodeSize < 2 || frame.image.data.minCodeSize > 8
          || frame.image.data.blocks.length === 0) {
          throw new Error("Invalid GIF frame.");
        }
        const local = geometry(area.width, area.height, options);
        const { pixels } = decompressFrame(frame, gif.gct, false);
        const edited = transformIndices(pixels, area.width, area.height, local, options.scale);
        const x = a * area.left + c * area.top + e - local.matrix[4];
        const y = b * area.left + d * area.top + f - local.matrix[5];
        const frameSettings = {
          palette: frame.image.lct ? paletteColors(frame.image.lct) : undefined,
          delay: control?.delay,
          disposal: control?.extras.disposal,
          transparent: control?.extras.transparentColorGiven ? control.transparentColorIndex : undefined,
        };
        for (const target of targets) {
          writeGifTile(target, x, y, local, edited, frameSettings);
          if (performance.now() - lastYield > 50) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            lastYield = performance.now();
          }
        }
        control = undefined;
        frameCount++;
      }
      if (frame.text) control = undefined;
    }
    if (!frameCount) throw new Error("GIF contains no image frames.");
    return targets.map(({ writer, parts, flush }) => {
      writer.end();
      flush();
      return new Blob(parts, { type: "image/gif" });
    });
  }

  async function exportImage(entry, options) {
    const transform = geometry(entry.width, entry.height, options);
    const [a, b, c, d] = transform.matrix;
    if (a === 1 && b === 0 && c === 0 && d === 1) return entry.file;
    checkSize(transform);
    const [image] = await (entry.extension === "png"
      ? renderPng(entry, transform, [transform])
      : renderGif(entry.file, options));
    return image;
  }

  async function exportTiles(entry, options, queued) {
    const transform = geometry(entry.width, entry.height, options);
    const grid = splitGrid(transform, options.split);
    checkSize(transform);
    if (grid.rows * grid.columns > maxZipEntries - queued) throw new ImageError("tooManyTiles");

    const dot = entry.file.name.lastIndexOf(".");
    const stem = entry.file.name.slice(0, dot);
    const extension = entry.file.name.slice(dot);
    const tiles = [];
    for (let row = 0; row < grid.rows; row++) {
      const top = grid.y + row * grid.tileHeight;
      const y = Math.max(top, grid.top);
      const height = Math.min(top + grid.tileHeight, grid.bottom) - y;
      for (let column = 0; column < grid.columns; column++) {
        const left = grid.x + column * grid.tileWidth;
        const x = Math.max(left, grid.left);
        const width = Math.min(left + grid.tileWidth, grid.right) - x;
        const name = `${stem}_${row + 1}_${column + 1}${extension}`;
        tiles.push({ x, y, width, height, name });
      }
    }
    const images = entry.extension === "png"
      ? await renderPng(entry, transform, tiles)
      : await renderGif(entry.file, options, tiles);
    return tiles.map(({ name }, i) => ({ name, blob: images[i] }));
  }

  function zipImages(images) {
    if (images.length > maxZipEntries) throw new ImageError("tooManyTiles");
    const files = Object.create(null);
    const counts = new Map();
    for (const { name } of images) {
      const key = name.toLowerCase();
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    images.forEach(({ name, bytes }, i) => {
      const path = counts.get(name.toLowerCase()) > 1 ? `${i + 1}/${name}` : name;
      files[path] = bytes;
    });
    return new Blob([zipSync(files, { level: 0 })], { type: "application/zip" });
  }

  return { defaults, splitDefaults, ImageError, loadEntry, geometry, splitGrid, exportImage, exportTiles, zipImages };
})();
