const assert = require("node:assert/strict");
const { join } = require("node:path");
const { after, before, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { unzipSync } = require("fflate");
const { GifReader, GifWriter } = require("omggif");
const { chromium } = require("playwright");

const editorUrl = pathToFileURL(join(__dirname, "..", "index.html")).href;
const colors = [
  [255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255],
  [255, 255, 0, 255], [0, 255, 255, 255], [0, 0, 0, 0],
];
let browser;

before(async () => {
  const channel = process.platform === "win32" ? "msedge" : undefined;
  browser = await chromium.launch({ channel });
});
after(async () => {
  await browser?.close();
});

async function openEditor(t, locale) {
  const context = await browser.newContext({ locale, offline: true });
  const page = await context.newPage();
  const unexpected = [];
  page.on("pageerror", (error) => unexpected.push(error.message));
  page.on("request", (request) => {
    if (/^https?:/.test(request.url())) unexpected.push(request.url());
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(unexpected, []);
  });
  await page.goto(editorUrl);
  return page;
}

async function makePng(page, width = 3, height = 2, rgba = colors.flat()) {
  const base64 = await page.evaluate(({ width, height, rgba }) => {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (rgba) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    }
    return canvas.convertToBlob().then(async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    });
  }, { width, height, rgba });
  return Buffer.from(base64, "base64");
}

function makeGif(animated) {
  const output = [];
  const writer = new GifWriter(output, 5, 4, {
    palette: [0, 0xff0000, 0x00ff00, 0x0000ff],
    ...(animated ? { loop: 3 } : {}),
  });
  writer.addFrame(0, 0, 5, 4, [1, 0, 1, 2, 0, 1, 1, 2, 1, 0, 2, 3, 0, 3, 0, 3, 1, 2, 0, 0], {
    transparent: 0, disposal: 1, delay: 13,
  });
  if (animated) {
    writer.addFrame(1, 0, 3, 2, [1, 2, 0, 3, 0, 1], {
      palette: [0xffffff, 0xffff00, 0x00ffff, 0xff00ff], transparent: 0, disposal: 3, delay: 21,
    });
    writer.addFrame(0, 2, 2, 2, [1, 2, 0, 2], { transparent: 0, disposal: 2, delay: 7 });
    writer.addFrame(3, 1, 2, 2, [3, 0, 0, 3], { transparent: 0, disposal: 1, delay: 33 });
  }
  writer.end();
  return Buffer.from(output);
}

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator(selector).click()]);
  const parts = [];
  for await (const part of await file.createReadStream()) parts.push(part);
  return { name: file.suggestedFilename(), bytes: Buffer.concat(parts) };
}

function decode(page, bytes, type) {
  return page.evaluate(async ({ base64, type }) => {
    const decoder = new ImageDecoder({
      type,
      data: Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)),
    });
    await decoder.tracks.ready;
    const frames = [];
    for (let frameIndex = 0; frameIndex < decoder.tracks.selectedTrack.frameCount; frameIndex++) {
      const { image } = await decoder.decode({ frameIndex });
      const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
      const ctx = canvas.getContext("2d");
      ctx.drawImage(image, 0, 0);
      const { width, height, data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      frames.push({ width, height, pixels: Array.from(data) });
      image.close();
    }
    decoder.close();
    return frames;
  }, { base64: Buffer.from(bytes).toString("base64"), type });
}

function flippedRotatedFrame({ width, height, pixels }) {
  const expected = [];
  for (let y = 0; y < width * 3; y++) {
    for (let x = 0; x < height * 3; x++) {
      const offset = ((height - 1 - Math.floor(x / 3)) * width + width - 1 - Math.floor(y / 3)) * 4;
      expected.push(...pixels.slice(offset, offset + 4));
    }
  }
  return { width: height * 3, height: width * 3, pixels: expected };
}

async function batchEdit(page) {
  await page.locator("#scale").selectOption("3");
  await page.locator("#flip-x").check();
  await page.locator("#rotation").selectOption("90");
}

test("offline file picker, pixel-accurate preview and PNG, bilingual reset", async (t) => {
  const page = await openEditor(t, "en-US");
  assert.equal(await page.title(), "Pixel Image Editor");
  assert.equal(await page.locator("#save").isDisabled(), true);
  const png = await makePng(page);
  const files = [
    { name: "fake.png", mimeType: "image/png", buffer: Buffer.from("Not an image") },
    { name: "first.PNG", mimeType: "image/png", buffer: png },
    { name: "second.png", mimeType: "image/png", buffer: png },
  ];
  const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#pick").click()]);
  await picker.setFiles(files);
  await page.getByRole("button", { name: "first.PNG", exact: true }).waitFor();
  assert.match(await page.locator("#errors").textContent(), /fake\.png: Only PNG and GIF/);
  assert.equal(await page.locator('[aria-current="true"]').textContent(), "first.PNG");
  await batchEdit(page);
  assert.equal(await page.locator("#original-size").textContent(), "3 \u00d7 2");
  assert.equal(await page.locator("#preview-size").textContent(), "6 \u00d7 9");
  const expected = flippedRotatedFrame({ width: 3, height: 2, pixels: colors.flat() });
  const { x, y, width, height } = await page.locator("#preview-frame").boundingBox();
  assert.equal(width, expected.width);
  assert.equal(height, expected.height);
  const preview = await page.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width, height } });
  const [visible] = await decode(page, preview, "image/png");
  assert.equal(visible.width, expected.width);
  assert.equal(visible.height, expected.height);
  for (let i = 0; i < expected.pixels.length; i += 4) {
    if (expected.pixels[i + 3]) assert.deepEqual(visible.pixels.slice(i, i + 4), expected.pixels.slice(i, i + 4));
  }
  const saved = await download(page, "#save");
  assert.equal(saved.name, "first.PNG");
  assert.deepEqual(await decode(page, saved.bytes, "image/png"), [expected]);
  await page.getByRole("button", { name: "Remove first.PNG" }).click();
  assert.equal(await page.locator('[aria-current="true"]').textContent(), "second.png");
  assert.equal(await page.locator("#preview-size").textContent(), "6 \u00d7 9");
  await page.locator("#language").selectOption("zh-Hant");
  assert.equal(await page.title(), "像素圖片編輯器");
  assert.equal(await page.locator('[aria-current="true"]').textContent(), "second.png");
  await page.locator("#clear").click();
  assert.equal(await page.locator("#file-list li").count(), 0);
  assert.equal(await page.locator("#original-image").getAttribute("src"), null);
  assert.equal(await page.locator("#empty-preview").isVisible(), true);
  assert.equal(await page.locator("#save-all").isDisabled(), true);
  assert.equal(await page.locator("#scale").inputValue(), "1");
  assert.equal(await page.locator("#rotation").inputValue(), "0");
  assert.equal(await page.locator("#flip-x").isChecked(), false);
  assert.equal(await page.locator("#language").inputValue(), "zh-Hant");
  await page.locator("#file-input").setInputFiles(files[1]);
  await page.getByRole("button", { name: "first.PNG", exact: true }).waitFor();
  assert.deepEqual((await download(page, "#save")).bytes, png);
});

test("GIF exports transform each composited frame and ZIP keeps every filename", async (t) => {
  const page = await openEditor(t, "zh-TW");
  assert.equal(await page.locator("html").getAttribute("lang"), "zh-Hant");
  const gif = makeGif(true);
  const still = makeGif(false);
  const png = await makePng(page);
  await page.evaluate((files) => {
    const transfer = new DataTransfer();
    for (const { name, base64, type } of files) {
      transfer.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
    }
    document.body.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, [
    { name: "走路.gif", base64: gif.toString("base64"), type: "image/gif" },
    { name: "走路.gif", base64: still.toString("base64"), type: "image/gif" },
    { name: "sprite.png", base64: png.toString("base64"), type: "image/png" },
  ]);
  await page.getByRole("button", { name: "sprite.png", exact: true }).waitFor();
  assert.equal(await page.locator('[aria-current="true"]').textContent(), "走路.gif");
  await batchEdit(page);
  assert.equal(await page.locator("#preview-size").textContent(), "12 \u00d7 15");
  const saved = await download(page, "#save");
  assert.equal(saved.name, "走路.gif");
  const expected = (await decode(page, gif, "image/gif")).map(flippedRotatedFrame);
  assert.equal(expected.length, 4);
  assert.deepEqual(await decode(page, saved.bytes, "image/gif"), expected);
  const source = new GifReader(gif);
  const result = new GifReader(saved.bytes);
  assert.equal(result.loopCount(), 3);
  assert.equal(result.numFrames(), 4);
  for (let i = 0; i < result.numFrames(); i++) {
    const before = source.frameInfo(i);
    const after = result.frameInfo(i);
    for (const property of ["delay", "disposal", "transparent_index", "has_local_palette"]) {
      assert.equal(after[property], before[property], `frame ${i}: ${property}`);
    }
  }
  const zipped = await download(page, "#save-all");
  assert.equal(zipped.name, "pixel-images.zip");
  const files = unzipSync(zipped.bytes);
  assert.deepEqual(Object.keys(files), ["1/走路.gif", "2/走路.gif", "sprite.png"]);
  assert.deepEqual(Buffer.from(files["1/走路.gif"]), saved.bytes);
  const stillReader = new GifReader(files["2/走路.gif"]);
  assert.equal(stillReader.loopCount(), null);
  assert.equal(stillReader.numFrames(), 1);
  assert.deepEqual(await decode(page, files["2/走路.gif"], "image/gif"),
    (await decode(page, still, "image/gif")).map(flippedRotatedFrame));
  await page.getByRole("button", { name: "sprite.png", exact: true }).click();
  assert.equal(await page.locator("#preview-size").textContent(), "6 \u00d7 9");
  assert.deepEqual(Buffer.from(files["sprite.png"]), (await download(page, "#save")).bytes);
});

test("scale choices and quarter turns keep exact pixel blocks with vertical flip", async (t) => {
  const page = await openEditor(t, "en-US");
  const buffer = await makePng(page);
  await page.locator("#file-input").setInputFiles({ name: "sprite.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: "sprite.png", exact: true }).waitFor();
  await page.locator("#flip-y").check();

  const layouts = [
    { angle: 0, rows: [[3, 4, 5], [0, 1, 2]] },
    { angle: 90, rows: [[0, 3], [1, 4], [2, 5]] },
    { angle: 180, rows: [[2, 1, 0], [5, 4, 3]] },
    { angle: 270, rows: [[5, 2], [4, 1], [3, 0]] },
  ];
  for (const [i, factor] of [1, 2, 3, 4, 5, 8, 10].entries()) {
    const { angle, rows } = layouts[i % layouts.length];
    await page.locator("#scale").selectOption(String(factor));
    await page.locator("#rotation").selectOption(String(angle));
    const pixels = rows.flatMap((row) => {
      const enlarged = row.flatMap((color) => Array(factor).fill(colors[color]).flat());
      return Array(factor).fill(enlarged).flat();
    });
    const width = rows[0].length * factor;
    const height = rows.length * factor;
    assert.equal(await page.locator("#preview-size").textContent(), `${width} \u00d7 ${height}`);
    const { bytes } = await download(page, "#save");
    assert.deepEqual(await decode(page, bytes, "image/png"), [{ width, height, pixels }]);
  }
});

test("a truncated GIF is not exported as a partial animation", async (t) => {
  const page = await openEditor(t, "en-US");
  const buffer = makeGif(true).subarray(0, -1);
  await page.locator("#file-input").setInputFiles({ name: "truncated.gif", mimeType: "image/gif", buffer });
  await page.getByRole("button", { name: "truncated.gif", exact: true }).waitFor();
  await page.locator("#scale").selectOption("2");
  await page.locator("#save").click();
  await page.getByText("truncated.gif: This image could not be exported.").waitFor();
});

test("oversized edits report which file cannot be saved", async (t) => {
  const page = await openEditor(t, "en-US");
  const buffer = await makePng(page, 1024, 1, null);
  await page.locator("#file-input").setInputFiles({ name: "wide.png", mimeType: "image/png", buffer });
  await page.getByRole("button", { name: "wide.png", exact: true }).waitFor();
  await page.locator("#scale").selectOption("10");
  await page.locator("#save").click();
  await page.getByText("wide.png: The edited image exceeds", { exact: false }).waitFor();
  assert.equal(await page.locator("#save").isEnabled(), true);
});
