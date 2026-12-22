"use strict";

const PixelImages = (() => {
  const { parse, buildStream, gifSchema, decompressFrame, GifWriter, zipSync } = PixelImageLibs;
  const defaults = Object.freeze({ scale: 1, flipX: false, flipY: false, rotation: 0 });
  const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10];
  const maxSide = 8192;
  const maxPixels = 16_777_216;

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

  async function renderPng(entry, transform) {
    const image = await loadImage(entry.url);
    const canvas = document.createElement("canvas");
    canvas.width = transform.width;
    canvas.height = transform.height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot initialize the image canvas.");
    context.imageSmoothingEnabled = false;
    context.setTransform(...transform.matrix);
    context.drawImage(image, 0, 0);
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Cannot encode PNG."));
      }, "image/png");
    });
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

  async function renderGif(file, options) {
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

    const buffer = [];
    const parts = [];
    const writer = new GifWriter(buffer, transform.width, transform.height, settings);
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
        writer.addFrame(x, y, local.width, local.height, edited, {
          palette: frame.image.lct ? paletteColors(frame.image.lct) : undefined,
          delay: control?.delay,
          disposal: control?.extras.disposal,
          transparent: control?.extras.transparentColorGiven ? control.transparentColorIndex : undefined,
        });
        parts.push(Uint8Array.from(buffer));
        buffer.length = 0;
        writer.setOutputBufferPosition(0);
        control = undefined;
        frameCount++;
        if (performance.now() - lastYield > 50) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          lastYield = performance.now();
        }
      }
      if (frame.text) control = undefined;
    }
    if (!frameCount) throw new Error("GIF contains no image frames.");
    writer.end();
    parts.push(Uint8Array.from(buffer));
    return new Blob(parts, { type: "image/gif" });
  }

  function exportImage(entry, options) {
    const transform = geometry(entry.width, entry.height, options);
    const [a, b, c, d] = transform.matrix;
    if (a === 1 && b === 0 && c === 0 && d === 1) return entry.file;
    checkSize(transform);
    return entry.extension === "png" ? renderPng(entry, transform) : renderGif(entry.file, options);
  }

  function zipImages(images) {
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

  return { defaults, ImageError, loadEntry, geometry, exportImage, zipImages };
})();
