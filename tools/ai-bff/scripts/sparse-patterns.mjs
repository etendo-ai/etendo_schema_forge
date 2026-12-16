// Prints the sparse-checkout patterns of one repository (see code-index-rules.mjs), one per line, for build-code-index.sh.
import { SPARSE } from './code-index-rules.mjs';

const patterns = SPARSE[process.argv[2]];
if (!patterns) { console.error(`unknown repository ${process.argv[2]}`); process.exit(2); }
console.log(patterns.join('\n'));
