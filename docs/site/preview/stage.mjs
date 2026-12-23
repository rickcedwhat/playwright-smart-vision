import { writeFileSync } from 'node:fs';
import { stage } from './site.mjs';
const rows = stage('published', 'incoming', process.env.ACTION, process.env.PR);
writeFileSync('changes.json', JSON.stringify(rows));
