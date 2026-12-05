"""Render collected Harbor evidence without rerunning an agent or executing its code."""
import argparse
import html
import json
import shutil
from datetime import datetime
from pathlib import Path
from urllib.parse import quote


def usage_value(usage, key):
    value = usage.get(key)
    if value is None:
        return 'not available'
    if isinstance(value, (int, float)):
        return f'{value:.2f}' if key == 'cost_usd' else f'{value:,}'
    return str(value)


def render(job: Path, destination: Path):
    destination.parent.mkdir(parents=True, exist_ok=True)
    cards = []
    for trial in sorted(p for p in job.iterdir() if p.is_dir()):
        result_path = trial / 'result.json'
        result = json.loads(result_path.read_text()) if result_path.exists() else {}
        evaluation_path = trial / 'verifier/evaluation.json'
        evaluation = json.loads(evaluation_path.read_text()) if evaluation_path.exists() else {}
        import os
        def link(p):
            return quote(os.path.relpath(p, destination.parent), safe='/')
        evidence = [p for p in trial.rglob('*') if p.is_file() and (p.name in {'evaluation.json', 'trajectory.json', 'AUTHORING-REPORT.md', 'questions.json', 'parent-review.json', 'provenance.json', 'observed-input-provenance.json', 'observed-consumer-package-lock.json', 'consumer-package-lock.json', 'result.json', 'run-1.json', 'run-2.json', 'run-3.json', 'trace.zip'})]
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
        metrics += f'<br>{sum(bool(s.get("valid")) for s in screens)}/{len(screens)} authoring validations passed · {sum(bool(s.get("roundtrip")) for s in screens)}/{len(screens)} Apply round trips passed'
        if (result.get('config', {}).get('source_trial') or {}).get('action') == 'regrade':
            metrics += '<br>Regrade of saved artifacts; no authoring agent launched.'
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
        def failure_messages(suite):
            messages = [error.get('message', '').split('\n')[0] for spec in suite.get('specs', []) for test in spec.get('tests', []) for run in test.get('results', []) for error in run.get('errors', [])]
            return messages + [message for child in suite.get('suites', []) for message in failure_messages(child)]
        for execution in executions:
            run_path = trial / f'verifier/run-{execution["run"]}.json'
            if run_path.exists():
                try:
                    for message in failure_messages(json.loads(run_path.read_text())):
                        errors += f'<li>Run {execution["run"]}: {html.escape(message)}</li>'
                except json.JSONDecodeError:
                    errors += f'<li>Run {execution["run"]}: no readable Playwright JSON report</li>'
        # All agent-produced text is escaped; HTML reports from agents are never embedded.
        cards.append(f'<section><h2>{html.escape(trial.name)}</h2><p><strong>{html.escape(status)}</strong></p><p>{metrics}</p><p>Coverage and policy review: {html.escape(evaluation.get("coverageReview", "not performed"))}</p><ul>{errors}</ul><details><summary>Independent validation details</summary><pre>{html.escape(json.dumps(evaluation or result, indent=2))}</pre></details>{images}<details><summary>Evidence and agent report</summary><ul>{links}</ul></details><label>Review notes<textarea data-trial="{html.escape(trial.name, quote=True)}" placeholder="Coverage gaps, questionable templates, follow-up questions…"></textarea></label></section>')
    config = job / 'config.json'
    configuration = json.loads(config.read_text()) if config.exists() else {}
    page = '''<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agent trial review</title><style>body{font:16px system-ui;max-width:1100px;margin:40px auto;padding:0 20px;color:#222;background:#fafafa}section{background:white;border:1px solid #ddd;border-radius:8px;padding:24px;margin:24px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13px}summary{cursor:pointer;margin:12px 0}.gallery{display:flex;flex-wrap:wrap;gap:12px}figure{margin:0;width:300px}img{max-width:100%;max-height:240px;border:1px solid #ddd}figcaption{font-size:13px;overflow-wrap:anywhere}textarea{display:block;width:95%;min-height:100px;margin:8px 0}button{padding:8px 14px}a{color:#24529a}</style><h1>Recording-to-test agent trial</h1><p>Automated evidence supports review; it does not establish recording coverage or acceptable test design. Independent agent trials and repeated executions of one suite are different measurements.</p><p>Notes are stored in this browser for this job. Export them to share with an agent; there is no automatic notification or server synchronization.</p><button id="export">Export review notes</button>'''
    video = Path(__file__).parent / 'recording-crm/input/demo-flow.mp4'
    import os
    recording = job / 'original-recording.mp4'
    if not recording.exists():
        shutil.copyfile(video, recording)
    video_url = quote(os.path.relpath(recording, destination.parent), safe='/')
    page += f'<details><summary>Original recording</summary><video controls preload="metadata" style="width:100%" src="{video_url}"></video></details>'
    expected = json.loads((Path(__file__).parent / 'recording-crm/tests/expected-behavior.json').read_text())
    page += '<details><summary>Human coverage checklist</summary><pre>' + html.escape(json.dumps(expected, indent=2)) + '</pre></details>'
    page += ''.join(cards) + '<details><summary>Run configuration</summary><pre>' + html.escape(json.dumps(configuration, indent=2)) + '</pre></details>'
    page += '''<script>const key='psv-harbor-notes:'+location.pathname;let notes={};try{notes=JSON.parse(localStorage.getItem(key)||'{}')}catch{}document.querySelectorAll('textarea').forEach(el=>{el.value=notes[el.dataset.trial]||'';el.oninput=()=>{notes[el.dataset.trial]=el.value;localStorage.setItem(key,JSON.stringify(notes))}});document.getElementById('export').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify({schemaVersion:1,job:location.pathname,notes},null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='review-notes.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};</script></html>'''
    destination.write_text(page)
    return destination

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('job', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    print(render(args.job.resolve(), (args.output or args.job / 'review.html').resolve()))
