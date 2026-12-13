// Rebuilds worker/types.js from the RARE_TYPES and WORLD_RARE tables in index.html:  node tools/gen-recorder-types.js
const fs = require("fs");
const s = fs.readFileSync(__dirname + "/../index.html", "utf8");
function grab(name) {
  const i = s.indexOf("var " + name + " = {"), j = s.indexOf("\n  };", i);
  return eval("(" + s.slice(i + ("var " + name + " = ").length, j + 4) + ")");
}
const t = [...new Set([...Object.keys(grab("RARE_TYPES")), ...Object.keys(grab("WORLD_RARE"))])].sort();
fs.writeFileSync(__dirname + "/../worker/types.js", "// Aircraft types the recorder looks for worldwide (RARE_TYPES + WORLD_RARE in index.html). Regenerate with tools/gen-recorder-types.js\nexport const TYPES = " + JSON.stringify(t) + ";\n");
console.log(t.length + " types");
