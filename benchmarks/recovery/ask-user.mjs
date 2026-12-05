import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

async function main() {
  const request = JSON.parse(process.argv[2] || fs.readFileSync(0, 'utf8'));
  if (typeof request.question !== 'string' || !request.question.trim() || request.question.length > 8000) throw new Error('Provide a nonempty question, at most 8000 characters.');
  if (request.options !== undefined && (!Array.isArray(request.options) || request.options.length > 10 || request.options.some(v => typeof v !== 'string' || v.length > 1000))) throw new Error('options must be at most 10 short strings.');
  const root = process.env.PSV_QUESTION_DIR || '/app/submission/questions';
  const timeout = Number(process.env.PSV_QUESTION_TIMEOUT_MS || 180000);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new Error('Question timeout must be positive.');
  fs.mkdirSync(root, { recursive: true });
  const id = crypto.randomUUID();
  const question = { id, question: request.question.trim(), options: request.options || [], context: String(request.context || '').slice(0, 8000), askedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(root, id + '.question.json'), JSON.stringify(question, null, 2)+'\n', { flag: 'wx', mode: 0o600 });
  console.error(`Question ${id} recorded. Waiting for the supervising user proxy.`);
  const deadline = Date.now() + timeout;
  while (true) {
    const answerFile = path.join(root, id + '.answer.json');
    if (fs.existsSync(answerFile)) {
      let answer;
      try { answer = JSON.parse(fs.readFileSync(answerFile, 'utf8')); }
      catch (error) {
        if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
      }
      if (answer !== undefined) {
        if (answer.questionId !== id || typeof answer.answer !== 'string' || !answer.answer.trim()) throw new Error('Invalid or mismatched supervisor answer.');
        console.log(JSON.stringify({ ...answer, status: 'answered' }));
        return;
      }
    }
    if (Date.now() >= deadline) break;
    await delay(Math.min(250, deadline - Date.now()));
  }
  console.log(JSON.stringify({ status: 'unanswered', questionId: id, instruction: 'No answer was received. Preserve the question and report the blocked decision; do not treat the timeout as approval.' }));
  process.exitCode = 2;

}
await main();
