// Generates a large, SAFE test file (example.test addresses never resolve) for load testing:
//   npm run generate:csv -- 1500        ->  ../sample/recipients-1500.csv
import fs from 'fs';
import path from 'path';

const count = Math.max(1, Number(process.argv[2] ?? 1000));
const lines = ['email'];
for (let i = 1; i <= count; i++) lines.push(`load.user${String(i).padStart(5, '0')}@example.test`);
const out = path.resolve(__dirname, `../../../sample/recipients-${count}.csv`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`Wrote ${count} addresses to ${out}`);
