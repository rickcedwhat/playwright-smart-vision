import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { submissionHash } from './recording/transition-submission.mjs';

const requireCore = createRequire(new URL('../packages/core/package.json', import.meta.url));
const fullContract = JSON.parse(fs.readFileSync(new URL('./recording-crm/acceptance-contract.json', import.meta.url)));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (dir, file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
const criteria = ['contract', 'coverage', 'negativeControls', 'namedActions', 'maintainability'];

function guidanceIdentity(provenance) {
  const keys = ['guidanceMode', 'guidanceSha256', 'skillHashes', 'intentVersion', 'packageVersion', 'installedLibrarySha256'];
  return Object.fromEntries(keys.filter(key => key in provenance).map(key => [key, provenance[key]]));
}

export function checkReplayGuidance(provenance, directory, gate) {
  if (!isDeepStrictEqual(guidanceIdentity(provenance), gate.guidance)) {
    throw new Error('Replay guidance differs from the reviewed creation task.');
  }
  const file = path.join(directory, 'AGENTS.md');
  const expected = gate.guidance.guidanceSha256;
  if (expected || fs.existsSync(file)) {
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || digest(fs.readFileSync(file)) !== expected) {
      throw new Error('Replay guidance bytes do not match the reviewed AGENTS.md.');
    }
  }
}

function executionReportHash(dir, role, execution) {
  const name = `run-${execution.run}.json`;
  const file = path.join(dir, 'verifier', name);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${role} needs the original Playwright report ${name}.`);
  }
  const bytes = fs.readFileSync(file);
  let report;
  try { report = JSON.parse(bytes); }
  catch { throw new Error(`${role} has an invalid Playwright report ${name}.`); }
  if (!Array.isArray(report?.suites) || !report.suites.length ||
      report.stats?.expected !== execution.tests || report.stats.unexpected !== 0 ||
      report.stats.skipped !== execution.skipped) {
    throw new Error(`${role} report ${name} does not match the passing execution.`);
  }
  return digest(bytes);
}

function inspectTrial(dir, role) {
  const result = read(dir, 'result.json');
  const provenanceBytes = fs.readFileSync(path.join(dir, 'artifacts/provenance.json'));
  const provenance = JSON.parse(provenanceBytes);
  const collected = [['consumer-package-lock.json', provenance.consumerLockSha256]];
  if (provenance.tarballSha256) collected.push(['library.tgz', provenance.tarballSha256]);
  if (provenance.guidanceSha256) collected.push(['AGENTS.md', provenance.guidanceSha256]);
  for (const [name, expected] of collected) {
    const file = path.join(dir, 'artifacts', name);
    if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() || digest(fs.readFileSync(file)) !== expected) {
      throw new Error(`${role} artifact ${name} is missing or does not match its recorded hash.`);
    }
  }
  const bytes = fs.readFileSync(path.join(dir, 'verifier/evaluation.json'));
  const evaluation = JSON.parse(bytes);
  const contractBytes = fs.readFileSync(path.join(dir, 'artifacts/acceptance-contract.json'));
  const contract = JSON.parse(contractBytes);
  if (!isDeepStrictEqual(contract, fullContract)) {
    throw new Error(`${role} needs the full CRM creation contract and all required observations.`);
  }
  const acceptance = evaluation.acceptance;
  if (!result.id || result.exception_info || evaluation.automatedChecksPassed !== true ||
      evaluation.errors?.length !== 0 || !evaluation.screens?.length ||
      !evaluation.screens.every(s => s.valid === true && s.roundtrip === true) ||
      evaluation.executions?.length !== 3 || !evaluation.executions.every((run, i) =>
        run.run === i + 1 && run.passed === true && run.exitCode === 0 && run.tests > 0 && run.skipped === 0)) {
    throw new Error(`${role} needs valid, regenerable screens and three successful executions.`);
  }
  if (digest(contractBytes) !== provenance.acceptanceContractSha256 ||
      acceptance?.claimsComplete !== true || acceptance.errors?.length !== 0 ||
      acceptance.contractId !== contract.id || acceptance.revision !== contract.revision ||
      !contract.required?.length || acceptance.requirements?.length !== contract.required.length ||
      !contract.required.every(({ id }) => acceptance.requirements.some(row =>
        row.id === id && row.claimedStatus === 'claimed' && row.evidence?.length && !row.referenceIssues?.length))) {
    throw new Error(`${role} needs complete claims for the recorded contract.`);
  }
  return {
    result, provenance, evaluation,
    binding: { trialId: result.id, evaluationSha256: digest(bytes),
      provenanceSha256: digest(provenanceBytes),
      reportSha256: evaluation.executions.map(run => executionReportHash(dir, role, run)) },
  };
}

const mouseActions = new Set(['click', 'dblclick', 'move', 'down', 'up']);
const positionActions = new Set(['click', 'dblclick', 'hover', 'tap', 'check', 'uncheck', 'setChecked']);

function coordinateLines(file, source) {
  // Parse without loading or running any code from the submission.
  const ts = requireCore('typescript');
  const tree = ts.createSourceFile(file, source, {
    languageVersion: ts.ScriptTarget.Latest,
    // Otherwise a standalone "await (page.mouse)" can parse as a call to a function named await.
    setExternalModuleIndicator(tree) { tree.externalModuleIndicator = true; },
  });
  const lines = [];
  function unwrap(expr) {
    while (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) ||
           ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr) ||
           ts.isSatisfiesExpression(expr) || ts.isExpressionWithTypeArguments(expr)) {
      expr = expr.expression;
    }
    return expr;
  }
  function literalKey(expr) {
    const key = unwrap(expr);
    if (ts.isStringLiteralLike(key)) return key.text;
  }
  function member(expr) {
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    if (ts.isElementAccessExpression(expr)) return literalKey(expr.argumentExpression);
  }
  function isCoordinateCall(call) {
    const callee = unwrap(call.expression);
    const action = member(callee);
    if (!action) return false;
    const device = member(unwrap(callee.expression));
    if (device === 'mouse' && mouseActions.has(action)) return true;
    if (device === 'touchscreen' && action === 'tap') return true;
    const drag = action === 'dragTo' || action === 'dragAndDrop';
    if (!drag && !positionActions.has(action)) return false;
    return call.arguments.some(argument => {
      const arg = unwrap(argument);
      return ts.isObjectLiteralExpression(arg) && arg.properties.some(property => {
        const name = property.name;
        const key = name && ts.isComputedPropertyName(name) ? literalKey(name.expression) : name?.text;
        return drag ? key === 'sourcePosition' || key === 'targetPosition' : key === 'position';
      });
    });
  }
  function visit(node) {
    if (ts.isCallExpression(node) && isCoordinateCall(node)) {
      lines.push(tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return lines;
}

// Check the frozen source itself, including helpers from older verifiers.
// This catches common direct actions. A reviewer still checks indirect calls.
export function blockersFor(root) {
  const blockers = [];
  for (const file of fs.readdirSync(root, { recursive: true }).sort()) {
    if (file.split(path.sep).some(name => ['test-results', 'playwright-report'].includes(name))) continue;
    if (!/\.[cm]?[jt]sx?$/.test(file) || !fs.statSync(path.join(root, file)).isFile()) continue;
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    for (const line of coordinateLines(file, source)) {
      blockers.push(`${file}:${line} uses a coordinate action. Use a named PSV action and rerun creation.`);
    }
  }
  if (fs.existsSync(path.join(root, 'questions.json'))) {
    const pending = read(root, 'questions.json');
    if (!Array.isArray(pending) || pending.length) blockers.push('Unresolved product intent in questions.json.');
  }
  const questions = path.join(root, 'questions');
  if (fs.existsSync(questions)) {
    for (const file of fs.readdirSync(questions).sort().filter(name => name.endsWith('.question.json'))) {
      const id = file.slice(0, -'.question.json'.length);
      const question = read(questions, file);
      const answerFile = id + '.answer.json';
      const answer = fs.existsSync(path.join(questions, answerFile)) && read(questions, answerFile);
      if (!id || question.id !== id || answer?.questionId !== id || typeof answer.answer !== 'string' || !answer.answer.trim()) {
        blockers.push(`Unanswered product question in ${file}. Escalate it before continuing.`);
      }
    }
  }
  return blockers;
}

export function creationReview(trial, baselineDir) {
  const creation = inspectTrial(trial, 'Creation');
  const baseline = inspectTrial(baselineDir, 'Baseline');
  const a = creation.provenance;
  const b = baseline.provenance;
  if (a.maintenanceMode || a.negativeControlId || !creation.result.agent_info?.name ||
      creation.result.agent_info.name === 'nop' ||
      baseline.result.agent_info?.name !== 'nop' || b.maintenanceMode !== 'baseline' ||
      creation.result.id === baseline.result.id) {
    throw new Error('Expected a creation trial and a separate nop baseline replay.');
  }
  for (const key of ['libraryCommit', a.tarballSha256 ? 'tarballSha256' : 'libraryDistributionSha256',
    'videoSha256', 'appSha256', 'acceptanceContractSha256', 'verifierInputsSha256', 'consumerLockSha256']) {
    if (!a[key] || a[key] !== b[key]) throw new Error('Baseline differs from creation on ' + key);
  }
  // Baseline preparation rewrites task.toml, so compare its recorded source.
  if (!a.taskSha256 || a.taskSha256 !== b.creationTaskSha256) {
    throw new Error('Baseline must record the original creation task hash. Prepare and run a new baseline.');
  }
  const guidance = guidanceIdentity(a);
  if (!a.instructionSha256 || a.instructionSha256 !== b.instructionSha256 ||
      !isDeepStrictEqual(guidance, guidanceIdentity(b))) {
    throw new Error('Baseline instructions or guidance differ from creation.');
  }
  const source = path.join(trial, 'artifacts/submission');
  const seed = submissionHash(source);
  if (seed !== b.seedSubmissionSha256 || seed !== submissionHash(path.join(baselineDir, 'artifacts/submission'))) {
    throw new Error('Baseline must replay the unchanged creation submission.');
  }
  return {
    schemaVersion: 1,
    evidence: { creation: creation.binding, baseline: baseline.binding, submissionSha256: seed,
      creationTaskSha256: a.taskSha256, guidance },
    blockers: blockersFor(source),
    sourceFlags: creation.evaluation.sourceFlags ?? [],
    reviewer: '', rationale: '',
    decisions: Object.fromEntries(criteria.map(key => [key, 'pending'])),
  };
}

export function requireReview(trial, baselineDir, decisionFile, seed, preparedRoot) {
  if (!baselineDir || !decisionFile) throw new Error('Maintenance requires a baseline trial and a separate human review file.');
  const current = creationReview(trial, baselineDir);
  if (current.blockers.length) throw new Error(current.blockers.join('\n'));
  const file = fs.realpathSync(decisionFile);
  for (const dir of [trial, baselineDir, preparedRoot]) {
    if (file.startsWith(fs.realpathSync(dir) + path.sep)) throw new Error('Store human review outside both frozen trials and the source task.');
  }
  const bytes = fs.readFileSync(file);
  const review = JSON.parse(bytes);
  if (review.schemaVersion !== 1 || seed !== current.evidence.submissionSha256 ||
      !isDeepStrictEqual(review.evidence, current.evidence) ||
      !isDeepStrictEqual(review.sourceFlags, current.sourceFlags) ||
      !isDeepStrictEqual(review.blockers, current.blockers)) {
    throw new Error('Review does not match the current evidence. Repeat the review.');
  }
  if (![review.reviewer, review.rationale].every(v => typeof v === 'string' && v.trim()) ||
      !criteria.every(key => review.decisions?.[key] === 'approved')) {
    throw new Error('Human review is pending or declined. Check all five decisions, reviewer and rationale.');
  }
  return { ...current.evidence, reviewSha256: digest(bytes) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [trial, baseline] = process.argv.slice(2);
  if (!trial || !baseline) throw new Error('Usage: node benchmarks/creation-gate.mjs <creation-trial> <baseline-trial>');
  const review = creationReview(trial, baseline);
  console.log(JSON.stringify(review, null, 2));
  if (review.blockers.length) process.exitCode = 2;
}
