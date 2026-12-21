// Lets CLI scripts import server modules that start with `import "server-only"`.
// Usage: npx tsx --require ./scripts/server-only-shim.cjs scripts/<script>.ts
const Module = require("node:module");
const path = require("node:path");

const empty = path.join(__dirname, "../node_modules/next/dist/compiled/server-only/empty.js");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return empty;
  return resolve.call(this, request, ...rest);
};
