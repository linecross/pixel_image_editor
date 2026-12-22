const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { buildSync } = require("esbuild");

const vendor = join(__dirname, "vendor");

buildSync({
  stdin: {
    contents: `
      export { decompressFrame } from "gifuct-js";
      export { parse } from "js-binary-schema-parser";
      export { buildStream } from "js-binary-schema-parser/lib/parsers/uint8";
      export { default as gifSchema } from "js-binary-schema-parser/lib/schemas/gif";
      export { GifWriter } from "omggif";
      export { zipSync } from "fflate";
    `,
    resolveDir: __dirname,
  },
  bundle: true,
  format: "iife",
  globalName: "PixelImageLibs",
  minify: true,
  outfile: join(vendor, "codecs.js"),
});

const licenses = [
  ["gifuct-js", "LICENSE"],
  ["js-binary-schema-parser", "LICENSE"],
  ["omggif", "README"],
  ["fflate", "LICENSE"],
];
writeFileSync(join(vendor, "LICENSES.txt"), licenses.map(([name, file]) => {
  const license = readFileSync(join(__dirname, "node_modules", name, file), "utf8");
  return `${name}\n${"=".repeat(name.length)}\n${license.trim()}`;
}).join("\n\n") + "\n");
