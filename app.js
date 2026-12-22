"use strict";

const text = {
  en: {
    title: "Pixel Image Editor",
    language: "Language",
    files: "Files",
    pick: "Select images",
    noFiles: "No images added.",
    clear: "Clear All",
    comparison: "Comparison",
    drop: "Drag PNG or GIF images here",
    dropHelp: "or select files. You can add multiple images, including animated GIFs.",
    original: "Original",
    preview: "Preview",
    originalAlt: "Original image",
    previewAlt: "Edited image preview",
    save: "Save",
    saveAll: "Save All",
    batch: "Batch Edit",
    batchHelp: "Applies to all images.",
    scale: "Scale",
    flip: "Flip",
    horizontal: "Horizontal",
    vertical: "Vertical",
    rotate: "Rotate",
    remove: (name) => `Remove ${name}`,
    loading: "Opening images\u2026",
    saving: "Preparing download\u2026",
    invalidType: "Only PNG and GIF images are supported. Check the file extension and format.",
    cannotOpen: "This image could not be opened.",
    tooLarge: "The edited image exceeds 8192 pixels on one side or 16,777,216 pixels total.",
    cannotSave: "This image could not be exported.",
    cannotZip: "The ZIP archive could not be created.",
  },
  "zh-Hant": {
    title: "像素圖片編輯器",
    language: "語言",
    files: "檔案",
    pick: "選擇圖片",
    noFiles: "尚未加入圖片。",
    clear: "全部清除",
    comparison: "比較",
    drop: "將 PNG 或 GIF 圖片拖曳到這裡",
    dropHelp: "或選擇檔案。可一次加入多張圖片，包括 GIF 動畫。",
    original: "原始圖片",
    preview: "預覽",
    originalAlt: "原始圖片",
    previewAlt: "編輯後的圖片預覽",
    save: "儲存",
    saveAll: "全部儲存",
    batch: "批次編輯",
    batchHelp: "套用至所有圖片。",
    scale: "縮放",
    flip: "翻轉",
    horizontal: "水平",
    vertical: "垂直",
    rotate: "旋轉",
    remove: (name) => `移除 ${name}`,
    loading: "正在開啟圖片…",
    saving: "正在準備下載…",
    invalidType: "僅支援 PNG 和 GIF 圖片。請檢查副檔名和檔案格式。",
    cannotOpen: "無法開啟這張圖片。",
    tooLarge: "編輯後的圖片單邊超過 8192 像素，或總像素超過 16,777,216。",
    cannotSave: "無法匯出這張圖片。",
    cannotZip: "無法建立 ZIP 壓縮檔。",
  },
};

const get = (id) => document.getElementById(id);
const languageSelect = get("language");
const input = get("file-input");
const list = get("file-list");
const pickButton = get("pick");
const clearButton = get("clear");
const saveButton = get("save");
const saveAllButton = get("save-all");
const batch = get("batch");
const scale = get("scale");
const flipX = get("flip-x");
const flipY = get("flip-y");
const rotation = get("rotation");
const original = { image: get("original-image"), frame: get("original-frame"), size: get("original-size") };
const edited = { image: get("preview-image"), frame: get("preview-frame"), size: get("preview-size") };
const entries = [];
let selected = null;
let displayed = null;
let busy = "";
let errors = [];
let language = /^zh-(?:hant|tw|hk|mo)(?:-|$)/i.test(navigator.language) ? "zh-Hant" : "en";

function options() {
  return {
    scale: Number(scale.value),
    flipX: flipX.checked,
    flipY: flipY.checked,
    rotation: Number(rotation.value),
  };
}

function renderFeedback() {
  get("status").textContent = busy ? text[language][busy] : "";
  get("errors").replaceChildren(...errors.map(({ key, name }) => {
    const item = document.createElement("li");
    item.textContent = name ? `${name}: ${text[language][key]}` : text[language][key];
    return item;
  }));
}

function renderButtons() {
  pickButton.disabled = clearButton.disabled = batch.disabled = Boolean(busy);
  saveButton.disabled = Boolean(busy) || !selected;
  saveAllButton.disabled = Boolean(busy) || entries.length === 0;
  for (const button of list.querySelectorAll("button")) button.disabled = Boolean(busy);
}

function makeButton(label, className) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  return button;
}

function renderList() {
  const items = entries.map((entry) => {
    const item = document.createElement("li");
    const choose = makeButton(entry.file.name, "filename");
    choose.title = entry.file.name;
    choose.addEventListener("click", () => {
      selected = entry;
      renderPreview();
    });
    const remove = makeButton("\u00d7", "remove");
    remove.setAttribute("aria-label", text[language].remove(entry.file.name));
    remove.addEventListener("click", () => removeEntry(entry));
    item.append(choose, remove);
    return item;
  });
  list.replaceChildren(...items);
  get("empty-files").hidden = entries.length !== 0;
}

function sizeView(view, width, height) {
  view.frame.style.width = `${width}px`;
  view.frame.style.height = `${height}px`;
  view.size.textContent = `${width} \u00d7 ${height}`;
}

function renderPreview() {
  list.querySelectorAll(".filename").forEach((button, index) => {
    button.setAttribute("aria-current", String(entries[index] === selected));
  });
  get("empty-preview").hidden = Boolean(selected);
  get("views").hidden = !selected;
  if (displayed !== selected) {
    for (const view of [original, edited]) {
      if (selected) {
        view.image.src = selected.url;
        view.image.style.width = `${selected.width}px`;
        view.image.style.height = `${selected.height}px`;
        view.frame.parentElement.scrollTo(0, 0);
      } else {
        view.image.removeAttribute("src");
        sizeView(view, 0, 0);
        view.size.textContent = "";
      }
    }
    displayed = selected;
  }
  if (!selected) return;
  const { width, height } = selected;
  const transformed = PixelImages.geometry(width, height, options());
  sizeView(original, width, height);
  sizeView(edited, transformed.width, transformed.height);
  edited.image.style.transform = `matrix(${transformed.matrix.join(",")})`;
}

function renderLanguage() {
  document.documentElement.lang = language;
  document.title = text[language].title;
  languageSelect.value = language;
  for (const element of document.querySelectorAll("[data-text]")) {
    element.textContent = text[language][element.dataset.text];
  }
  for (const element of document.querySelectorAll("[data-alt]")) {
    element.alt = text[language][element.dataset.alt];
  }
  renderList();
  renderPreview();
  renderButtons();
  renderFeedback();
}

function removeEntry(entry) {
  const index = entries.indexOf(entry);
  entries.splice(index, 1);
  if (selected === entry) selected = entries[index] ?? entries[index - 1] ?? null;
  renderList();
  renderPreview();
  renderButtons();
  URL.revokeObjectURL(entry.url);
  (list.querySelector('[aria-current="true"]') || pickButton).focus();
}

function clearAll() {
  const previous = entries.splice(0);
  selected = null;
  errors = [];
  scale.value = PixelImages.defaults.scale;
  flipX.checked = PixelImages.defaults.flipX;
  flipY.checked = PixelImages.defaults.flipY;
  rotation.value = PixelImages.defaults.rotation;
  renderList();
  renderPreview();
  renderButtons();
  renderFeedback();
  for (const entry of previous) URL.revokeObjectURL(entry.url);
  pickButton.focus();
}

function report(error, key, name) {
  if (!(error instanceof PixelImages.ImageError)) console.error(name || key, error);
  errors.push({ key: error instanceof PixelImages.ImageError ? error.key : key, name });
}

async function addFiles(files) {
  if (busy || !files.length) return;
  busy = "loading";
  errors = [];
  renderButtons();
  renderFeedback();
  try {
    for (const file of files) {
      try {
        const entry = await PixelImages.loadEntry(file);
        entries.push(entry);
        selected ??= entry;
      } catch (error) {
        report(error, "cannotOpen", file.name);
      }
    }
  } finally {
    busy = "";
    renderList();
    renderPreview();
    renderButtons();
    renderFeedback();
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function save(all) {
  if (busy || !selected) return;
  busy = "saving";
  errors = [];
  renderButtons();
  renderFeedback();
  const edits = options();
  const targets = all ? entries : [selected];
  let name;
  try {
    const images = [];
    for (const entry of targets) {
      name = entry.file.name;
      await new Promise((resolve) => setTimeout(resolve, 0));
      const blob = await PixelImages.exportImage(entry, edits);
      if (all) images.push({ name, bytes: new Uint8Array(await blob.arrayBuffer()) });
      else download(blob, name);
    }
    if (all) {
      name = undefined;
      download(PixelImages.zipImages(images), "pixel-images.zip");
    }
  } catch (error) {
    report(error, name ? "cannotSave" : "cannotZip", name);
  } finally {
    busy = "";
    renderButtons();
    renderFeedback();
  }
}

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  renderLanguage();
});
pickButton.addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  const files = Array.from(input.files);
  input.value = "";
  void addFiles(files);
});
clearButton.addEventListener("click", clearAll);
saveButton.addEventListener("click", () => void save(false));
saveAllButton.addEventListener("click", () => void save(true));
batch.addEventListener("change", renderPreview);

let dragDepth = 0;
const hasFiles = (event) => event.dataTransfer.types.includes("Files");
document.addEventListener("dragenter", (event) => {
  if (!hasFiles(event)) return;
  dragDepth++;
  if (!busy) document.body.classList.add("dragging");
});
document.addEventListener("dragover", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = busy ? "none" : "copy";
});
document.addEventListener("dragleave", (event) => {
  if (hasFiles(event) && dragDepth > 0 && --dragDepth === 0) {
    document.body.classList.remove("dragging");
  }
});
document.addEventListener("drop", (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dragging");
  void addFiles(Array.from(event.dataTransfer.files));
});

renderLanguage();
