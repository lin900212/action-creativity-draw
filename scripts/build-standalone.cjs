"use strict";

const fs = require("fs");
const path = require("path");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const js = fs.readFileSync(path.join(root, "app.js"), "utf8");

let bundled = html
  .replace('<link rel="stylesheet" href="styles.css" />', `<style>\n${css}\n</style>`)
  .replace('<script src="app.js"></script>', `<script>\n${js}\n</script>`)
  // In standalone offline HTML, hide the relative v1/ link if opened directly via file:// unless v1 folder exists
  .replace('href="v1/"', 'href="v1/描線路徑工作台.html"');

const outPath = path.join(root, "描線路徑工作台.html");
fs.writeFileSync(outPath, bundled, "utf8");
console.log(`Built standalone bundle: ${outPath} (${bundled.length} bytes)`);
