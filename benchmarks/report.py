"""Render collected Harbor evidence without rerunning an agent or executing its code."""
import argparse
import html
import json
import shutil
import os
import math
import re
import hashlib
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote


def revision(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def report_identity(job, trials):
    """Keep notes tied to the job even while its trial results are changing."""
    identity_path = job / '.review-report-id'
    try:
        return read_report_identity(identity_path)
    except FileNotFoundError:
        pass

    job_result = job / 'result.json'
    job_id = json.loads(job_result.read_text()).get('id') if job_result.exists() else None
    trial_ids = [json.loads((p/'result.json').read_text()).get('id') for p in trials if (p/'result.json').exists()]
    report_id = revision(job_id or (sorted(set(identity for identity in trial_ids if identity)) or str(job.resolve())))

    # Publish a complete ID without overwriting one created by another renderer.
    with tempfile.NamedTemporaryFile(mode='w', dir=job) as candidate:
        candidate.write(report_id + '\n')
        candidate.flush()
        try:
            os.link(candidate.name, identity_path)
        except FileExistsError:
            return read_report_identity(identity_path)
    return report_id


def read_report_identity(path):
    report_id = path.read_text().strip()
    if not re.fullmatch(r'[a-f0-9]{64}', report_id):
        raise ValueError(f'Invalid review report ID in {path}.')
    return report_id


def file_digest(path):
    with path.open('rb') as source:
        return hashlib.file_digest(source, 'sha256').hexdigest()


def feedback_box(anchor, fingerprint, label, prompt):
    return (
        f'<details class="feedback"><summary>{html.escape(prompt)}</summary>'
        f'<label>Review note<textarea data-trial="{html.escape(anchor, quote=True)}" '
        f'data-revision="{fingerprint}" data-label="{html.escape(label, quote=True)}" rows="3">'
        '</textarea></label></details>'
    )


def usage_value(usage, key):
    value = usage.get(key)
    if value is None:
        return 'not available'
    if isinstance(value, (int, float)):
        return f'{value:.2f}' if key == 'cost_usd' else f'{value:,}'
    return str(value)


def recording_for_job(job: Path, current_recording: Path | None = None):
    """Never substitute today's input for a historical trial without checking its hash."""
    hashes = set()
    saved = []
    for trial in (p for p in job.iterdir() if p.is_dir()):
        for metadata in [trial/'artifacts/provenance.json', trial/'observed-input-provenance.json']:
            if metadata.exists():
                value = json.loads(metadata.read_text()).get('videoSha256')
                if value:
                    hashes.add(value)
        candidate = trial/'artifacts/input/demo-flow.mp4'
        if candidate.is_file() and candidate.resolve().is_relative_to((trial/'artifacts').resolve()):
            saved.append(candidate)
    warning = 'Original recording unavailable: no saved input or matching input hash was found. The current recording has not been substituted.'
    if len(hashes) > 1:
        return None, 'Original recording unavailable: this job contains different input recordings; a single video would misrepresent the trials.'
    expected = next(iter(hashes), None)
    digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
    recording = job/'original-recording.mp4'
    for candidate in saved:
        if expected is None or digest(candidate) == expected:
            if recording.exists():
                # Earlier report versions could have cached an unrelated video.
                return (recording if digest(recording) == digest(candidate) else candidate), ''
            shutil.copyfile(candidate, recording)
            return recording, ''
    if recording.exists():
        if expected and digest(recording) == expected:
            return recording, ''
        return None, 'Original recording unavailable: the preserved file has no matching recorded input hash or saved trial input. It was left untouched.'
    current = current_recording or Path(__file__).parent/'recording-crm/input/demo-flow.mp4'
    if expected and current.is_file() and digest(current) == expected:
        shutil.copyfile(current, recording)
        return recording, ''
    return None, warning


def coverage_checklist(trial: Path):
    artifacts = trial / 'artifacts'
    contract = artifacts / 'acceptance-contract.json'
    provenance = artifacts / 'provenance.json'
    try:
        if contract.is_file() and contract.resolve().is_relative_to(trial.resolve()):
            expected = json.loads(contract.read_text())
        else:
            metadata = json.loads(provenance.read_text()) if provenance.is_file() else {}
            if contract.exists() or not isinstance(metadata, dict) or metadata.get('scenario', 'recording-crm') != 'recording-crm':
                return '<p>Coverage contract unavailable for this trial.</p>'
            expected = json.loads((Path(__file__).parent / 'recording-crm/tests/expected-behavior.json').read_text())
    except (OSError, ValueError):
        return '<p>Coverage contract unreadable for this trial.</p>'
    return '<details><summary>Human coverage checklist</summary><pre>' + html.escape(json.dumps(expected, indent=2)) + '</pre></details>'


def render_raw(job: Path, destination: Path):
    destination.parent.mkdir(parents=True, exist_ok=True)
    cards = []
    for trial in sorted(p for p in job.iterdir() if p.is_dir()):
        result_path = trial / 'result.json'
        result = json.loads(result_path.read_text()) if result_path.exists() else {}
        evaluation_path = trial / 'verifier/evaluation.json'
        evaluation = json.loads(evaluation_path.read_text()) if evaluation_path.exists() else {}
        def link(p):
            return quote(os.path.relpath(p, destination.parent), safe='/')
        evidence = [p for p in trial.rglob('*') if p.is_file() and (p.name in {'acceptance-contract.json', 'coverage.json', 'negative-control.json', 'negative-control-result.json', 'coverage-review.json', 'evaluation.json', 'trajectory.json', 'AUTHORING-REPORT.md', 'questions.json', 'initial-user-feedback.md', 'USER-FEEDBACK.md', 'supervisor-log.jsonl', 'recovery-contract.json', 'parent-review.json', 'provenance.json', 'observed-input-provenance.json', 'observed-consumer-package-lock.json', 'consumer-package-lock.json', 'result.json', 'run-1.json', 'run-2.json', 'run-3.json', 'trace.zip'} or p.name.endswith(('.question.json', '.answer.json')))]
        links = ''.join(f'<li><a href="{link(p)}">{html.escape(str(p.relative_to(trial)))}</a></li>' for p in evidence)
        references = list(trial.glob('artifacts/**/screens/*/blank.png'))
        templates = list(trial.glob('artifacts/**/screens/*/templates/**/*.png'))
        failures = list(trial.glob('verifier/run-*-artifacts/**/test-failed-*.png'))
        def gallery(files):
            return ''.join(f'<figure><a href="{link(p)}"><img loading="lazy" src="{link(p)}"></a><figcaption>{html.escape(str(p.relative_to(trial)).split("/screens/", 1)[-1].replace("/templates/", "/"))}</figcaption></figure>' for p in files)
        images = f'<div class="gallery">{gallery(references)}</div><details><summary>Templates ({len(templates)})</summary><div class="gallery">{gallery(templates)}</div></details>'
        if failures:
            images += f'<h3>Independent run failures</h3><div class="gallery">{gallery(failures)}</div>'
        status = evaluation.get('overallStatus', 'Infrastructure incomplete or failed — inspect result')
        screens = evaluation.get('screens', [])
        executions = evaluation.get('executions', [])
        metrics = f'{len(screens)} screens · {sum(len(s.get("elements", [])) for s in screens)} targets · {sum(bool(r.get("passed")) for r in executions)}/{len(executions)} successful executions · {len(evaluation.get("sourceFlags", []))} source flags to review'
        metrics += f'<br>Interaction mode: {html.escape(str(evaluation.get("interactionMode", "not graded")))}'
        metrics += f'<br>{sum(bool(s.get("valid")) for s in screens)}/{len(screens)} authoring validations passed · {sum(bool(s.get("roundtrip")) for s in screens)}/{len(screens)} Apply round trips passed'
        if (result.get('config', {}).get('source_trial') or {}).get('action') == 'regrade':
            metrics += '<br>Regrade of saved artifacts; no authoring agent launched.'
        acceptance = evaluation.get('acceptance') or {}
        if acceptance:
            requirements = acceptance.get('requirements', [])
            claimed = sum(row.get('claimedStatus') == 'claimed' and not row.get('referenceIssues') for row in requirements)
            metrics += f'<br>Acceptance contract: {html.escape(str(acceptance.get("contractId", "unavailable")))} · {claimed}/{len(requirements)} required checks claimed with valid references · independent coverage approval pending'
            errors_list = acceptance.get('errors', [])
            metrics += ''.join(f'<br>Coverage gap: {html.escape(str(error))}' for error in errors_list)
        phase = result.get('agent_execution') or {}
        duration = 'not available'
        if phase.get('started_at') and phase.get('finished_at'):
            duration = f'{(datetime.fromisoformat(phase["finished_at"]) - datetime.fromisoformat(phase["started_at"])).total_seconds():.0f}s'
        usage = result.get('agent_result') or {}
        usage_text = ' · '.join(f'{label}: {usage_value(usage, key)}' for label, key in [('input tokens (includes cached)', 'n_input_tokens'), ('cached tokens', 'n_cache_tokens'), ('output tokens', 'n_output_tokens'), ('estimated cost USD (Harbor)', 'cost_usd')])
        metrics += f'<br>Agent execution phase: {duration} · {html.escape(usage_text)}'
        exception = result.get('exception_info') or {}
        if exception.get('exception_type'):
            metrics += f'<br>Run exception: {html.escape(str(exception["exception_type"]))}'
        errors = ''.join(f'<li>{html.escape(str(error))}</li>' for error in evaluation.get('errors', []))
        def error_message(error):
            text = str(error.get('message') or error.get('value') or error.get('stack') or 'Unknown Playwright error')
            return next((line.strip() for line in text.splitlines() if line.strip()), 'Unknown Playwright error')
        def failure_messages(suite):
            messages = [error_message(error) for error in suite.get('errors', [])]
            messages += [error_message(error) for spec in suite.get('specs', []) for test in spec.get('tests', []) for run in test.get('results', []) for error in run.get('errors', [])]
            return messages + [message for child in suite.get('suites', []) for message in failure_messages(child)]
        for execution in executions:
            run_path = trial / f'verifier/run-{execution["run"]}.json'
            if run_path.exists():
                try:
                    for message in failure_messages(json.loads(run_path.read_text())):
                        errors += f'<li>Run {execution["run"]}: {html.escape(message)}</li>'
                except json.JSONDecodeError:
                    errors += f'<li>Run {execution["run"]}: no readable Playwright JSON report</li>'
        # Scope the trial note to the summary and verification shown above it.
        checklist = coverage_checklist(trial)
        summary_note = feedback_box(trial.name, revision([result, evaluation, errors, checklist]), trial.name, 'Note on trial results')
        # All agent-produced text is escaped; HTML reports from agents are never embedded.
        cards.append(f'<section><h2>{html.escape(trial.name)}</h2><p><strong>{html.escape(status)}</strong></p><p>{metrics}</p><p>Coverage and policy review: {html.escape(evaluation.get("coverageReview", "not performed"))}</p><ul>{errors}</ul>{checklist}<details><summary>Independent validation details</summary><pre>{html.escape(json.dumps(evaluation or result, indent=2))}</pre></details>{summary_note}{images}<details><summary>Evidence and agent report</summary><ul>{links}</ul></details></section>')
    config = job / 'config.json'
    configuration = json.loads(config.read_text()) if config.exists() else {}
    page = '''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agent trial review</title><style>body{font:16px system-ui;max-width:1100px;margin:40px auto;padding:0 20px;color:#222;background:#fafafa}section{background:white;border:1px solid #ddd;border-radius:8px;padding:24px;margin:24px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}summary{cursor:pointer;margin:12px 0}.gallery{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;width:300px}img{max-width:100%;max-height:240px;border:1px solid #ddd}figcaption{font-size:13px;overflow-wrap:anywhere}textarea{display:block;width:95%;min-height:100px;margin:8px 0}button{padding:8px 14px}a{color:#24529a}</style><h1>Recording-to-test agent trial</h1><p>Automated evidence supports review; it does not establish recording coverage or acceptable test design. Independent agent trials and repeated executions of one suite are different measurements.</p><p>Notes are stored in this browser for this job. Export them to share with an agent; there is no automatic notification or server synchronization.</p><button id="export">Export review notes</button>'''
    recording, recording_warning = recording_for_job(job)
    if recording:
        video_url = quote(os.path.relpath(recording, destination.parent), safe='/')
        recording_html = f'<video controls preload="metadata" style="width:100%" src="{video_url}"></video>'
    else:
        recording_html = f'<p>{html.escape(recording_warning)}</p>'
    page += f'<details><summary>Original recording</summary>{recording_html}</details>'
    page += '<!-- trial evidence -->' + ''.join(cards) + '<details><summary>Run configuration</summary><pre>' + html.escape(json.dumps(configuration, indent=2)) + '</pre></details>'
    page += '<!-- end trial evidence --></html>'
    return page

def briefing_image(job, trial, item):
    path = (job / item['path']).resolve()
    trial_root = trial.resolve()
    if (not trial_root.is_relative_to(job.resolve()) or not path.is_relative_to(trial_root)
            or path.suffix.lower() not in {'.png', '.jpg', '.jpeg', '.webp'} or not path.is_file()):
        raise ValueError('Briefing images must exist inside the referenced trial.')
    return path


def read_briefing(job, path):
    """Only accept a reviewer-authored briefing bound to a real trial in this job."""
    explicit = path is not None
    if path is None:
        path = job / 'briefing.json'
    if not path.exists():
        if explicit:
            raise FileNotFoundError(f'Reviewer briefing does not exist: {path}')
        return None
    briefing = json.loads(path.read_text())
    trials = [p for p in job.iterdir() if p.is_dir() and (p / 'result.json').exists()]
    matching = [p for p in trials if json.loads((p / 'result.json').read_text()).get('id') == briefing.get('trialId')]
    if not briefing.get('trialId') or len(matching) != 1:
        raise ValueError('Briefing must identify exactly one recorded trial in this job.')
    section_ids = {
        'outcome', 'evidence', 'technical', 'export', 'import', 'notes-file', 'notes-status',
        'previous-notes', 'previous-note-list', 'lightbox', 'large', 'close', 'caption',
    }
    for number, section in enumerate(briefing.get('sections', [])):
        section_id = section.get('id', f'chapter-{number}')
        if not isinstance(section_id, str) or not re.fullmatch(r'[a-z][a-z0-9-]*', section_id) or section_id in section_ids:
            raise ValueError('Briefing section IDs must be unique stable slugs.')
        section_ids.add(section_id)
        image_ids = set()
        for item in section.get('images', []):
            if 'id' in item:
                image_id = item['id']
                if not isinstance(image_id, str) or not re.fullmatch(r'[a-z][a-z0-9-]*', image_id) or image_id in image_ids:
                    raise ValueError('Briefing image IDs must be unique stable slugs within each section.')
                image_ids.add(image_id)
            briefing_image(job, matching[0], item)
            if item.get('highlight'):
                h = item['highlight']
                values = [h.get(k) for k in ['x','y','width','height','imageWidth','imageHeight']]
                if any(not isinstance(v, (int,float)) or isinstance(v,bool) or not math.isfinite(v) for v in values):
                    raise ValueError('Highlight coordinates must be finite numbers.')
                x,y,w,height,iw,ih = values
                if min(x,y) < 0 or min(w,height,iw,ih) <= 0 or x+w > iw or y+height > ih:
                    raise ValueError('Highlight is outside its source image.')
    return briefing


def render(job: Path, destination: Path, briefing_path: Path | None = None):
    briefing = read_briefing(job, briefing_path)
    raw = render_raw(job, destination)
    recording, recording_warning = recording_for_job(job)
    trials = [p for p in sorted(job.iterdir()) if p.is_dir() and not p.name.startswith('.')]
    target = next((p for p in trials if (p/'result.json').exists() and briefing and json.loads((p/'result.json').read_text()).get('id') == briefing['trialId']), trials[0] if trials else None)
    evaluation = json.loads((target/'verifier/evaluation.json').read_text()) if target and (target/'verifier/evaluation.json').exists() else {}
    all_evaluations = [json.loads((p/'verifier/evaluation.json').read_text()) for p in trials if (p/'verifier/evaluation.json').exists()]
    if briefing is None:
        screens = [s for e in all_evaluations for s in e.get('screens', [])]
        executions = [r for e in all_evaluations for r in e.get('executions', [])]
    else:
        screens = evaluation.get('screens', [])
        executions = evaluation.get('executions', [])
    passed = sum(bool(r.get('passed')) for r in executions)
    roundtrips = sum(bool(s.get('roundtrip')) for s in screens)
    if briefing is None:
        if not all_evaluations:
            title = 'This run does not have an independent result yet.'
            lead = 'There is not enough verified evidence to judge the generated tests. The run record below shows whether setup failed or verification is still pending.'
        elif len(all_evaluations) != len(trials):
            title = 'Some authoring attempts are still unverified.'
            lead = f'{len(all_evaluations)} of {len(trials)} attempts have independent results. The remaining attempts must be checked before judging this job.'
        elif all(e.get('automatedChecksPassed') for e in all_evaluations):
            title = 'The generated tests passed. Coverage still needs review.'
            lead = f'The preserved suite passed {passed} of {len(executions)} independent executions. That establishes execution reliability for this sample; a reviewer still needs to check it against the recording.'
        else:
            title = 'The generated test is not a completed result.'
            lead = f'{passed} of {len(executions)} independent executions passed. Use the failed-run evidence below to understand where it stopped; asset validation alone does not establish a working flow.'
        briefing = {'title': title, 'lead': lead, 'takeaway': 'This is an automatic factual summary. A reviewer briefing can explain the choices, limitations and next step; raw evidence stays available below.', 'sections': []}
    esc = lambda value: html.escape(str(value), quote=True)
    url = lambda path: quote(os.path.relpath(path, destination.parent.resolve()), safe='/')
    paragraphs = lambda values: ''.join(f'<p>{esc(value)}</p>' for value in values)
    note_key = target.name if target else job.name
    report_id = report_identity(job, trials)
    navigation = '<a href="#outcome">Outcome</a>'
    content = ''
    section_revisions = {}
    for number, section in enumerate(briefing.get('sections', [])):
        section_id = section.get('id', f'chapter-{number}')
        navigation += f'<a href="#{section_id}">{esc(section.get("nav", section["title"]))}</a>'
        figures = ''
        image_revisions = []
        for item in section.get('images', []):
            image_path = briefing_image(job, target, item)
            source = url(image_path)
            caption = esc(item.get('caption', 'Evidence from this trial'))
            marker = ''
            if item.get('highlight'):
                h = item['highlight']
                marker = f'<span class="highlight" style="left:{100*h["x"]/h["imageWidth"]}%;top:{100*h["y"]/h["imageHeight"]}%;width:{100*h["width"]/h["imageWidth"]}%;height:{100*h["height"]/h["imageHeight"]}%" aria-hidden="true"></span>'
            small = ' small-evidence' if item.get('small') else ''
            fingerprint = revision([file_digest(image_path), item.get('highlight')])
            image_revisions.append(fingerprint)
            image_note = feedback_box(
                f'{note_key}:{section_id}:{item["id"]}', fingerprint,
                f'{section["title"]} · {item.get("caption", item["id"])}', 'Note on this image',
            ) if 'id' in item else ''
            figures += f'<figure class="{small}"><a class="zoom" href="{source}" data-caption="{caption}"><span class="image-wrap"><img loading="lazy" src="{source}" alt="{caption}">{marker}</span></a><figcaption>{caption}</figcaption>{image_note}</figure>'
        if section.get('layout') == 'comparison':
            figures = f'<div class="screen-comparison">{figures}</div>'
        elif section.get('images') and all(item.get('small') for item in section['images']):
            figures = f'<div class="crop-comparison">{figures}</div>'
        code = ''.join(f'<figure><figcaption>{esc(item["label"])}</figcaption><pre><code>{esc(item["text"])}</code></pre></figure>' for item in section.get('code', []))
        if code:
            code = f'<div class="code-comparison">{code}</div>'
        poster = f' poster="{url(job / "recording-poster.jpg")}"' if recording == job/'original-recording.mp4' and (job / 'recording-poster.jpg').exists() else ''
        video = ''
        if section.get('video'):
            video = f'<figure><video controls preload="metadata"{poster} src="{url(recording)}"></video><figcaption>The original input recording.</figcaption></figure>' if recording else f'<p class="takeaway">{esc(recording_warning)}</p>'
        section_revision = revision([section, image_revisions, file_digest(recording) if recording and section.get('video') else None])
        section_revisions[section_id] = section_revision
        section_note = feedback_box(f'{note_key}:{section_id}', section_revision, section['title'], 'Note on this section')
        content += f'<section id="{section_id}"><h2>{esc(section["title"])}</h2>{paragraphs(section.get("paragraphs", []))}{video}{figures}{code}{section_note}</section>'
    has_video = any(section.get('video') for section in briefing.get('sections', []))
    start = raw.index('<!-- trial evidence -->' if has_video else '<details><summary>Original recording')
    technical = raw[start:raw.index('<!-- end trial evidence -->')]
    navigation += '<a href="#evidence">Evidence & details</a>'
    targets_label = esc(briefing.get('targetsLabel', 'named targets authored'))
    stats = f'<div class="stats"><div><strong>{roundtrips}/{len(screens)}</strong><span>screens survived Apply</span></div><div><strong>{passed}/{len(executions)}</strong><span>independent flow runs passed</span></div><div><strong>{sum(len(s.get("elements", [])) for s in screens)}</strong><span>{targets_label}</span></div></div>'
    template = (Path(__file__).with_name('report-template.html')).read_text()
    outcome_revision = revision([briefing['title'], briefing['lead'], briefing['takeaway'], stats])
    report_revision = revision([outcome_revision, section_revisions, all_evaluations])
    outcome_note = feedback_box(f'{note_key}:outcome', outcome_revision, 'Outcome', 'Note on the outcome')
    replacements = {'__TITLE__':esc(briefing['title']), '__LEAD__':esc(briefing['lead']), '__TAKEAWAY__':esc(briefing['takeaway']), '__NAV__':navigation, '__STATS__':stats, '__CHAPTERS__':content, '__EVIDENCE__':technical, '__OUTCOME_NOTE__':outcome_note, '__REPORT_ID__':report_id, '__REPORT_REVISION__':report_revision, '__FEEDBACK_SCRIPT__':Path(__file__).with_name('report-feedback.js').read_text()}
    page = template
    # Single-pass substitution avoids interpreting marker-like text in reviewer prose.
    page = re.sub('|'.join(re.escape(key) for key in replacements), lambda m: replacements[m.group()], page)
    destination.write_text(page)
    if briefing_path is not None and briefing_path.resolve() != (job/'briefing.json').resolve():
        shutil.copyfile(briefing_path, job/'briefing.json')
    return destination


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('job', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--briefing', type=Path, help='Reviewer-written narrative JSON, bound to this trial ID.')
    args = parser.parse_args()
    print(render(args.job.resolve(), (args.output or args.job / 'review.html').resolve(), args.briefing.resolve() if args.briefing else None))
