import { compileFile } from "../src/compiler/compile";
import { writeFileSync } from "node:fs";
const th = Number(process.argv[3] ?? 0);
writeFileSync(process.argv[2]!.replace(/\.js$/, "") .replace("bench/", "out/") + `-gc${th}.exe`, compileFile(process.argv[2]!, { gcThreshold: th }));
