import { compileFile } from "../src/compiler/compile";
import { regStats } from "../src/compiler/fngen";
compileFile(process.argv[2]!);
console.log(regStats);
