import importlib.util
import json
import hashlib
import tempfile
import unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location('report', Path(__file__).parents[1] / 'report.py')
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)

class ReportTests(unittest.TestCase):
    def test_collected_recovery_metadata_is_linked_without_manual_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)/'job'; artifacts=job/'trial/artifacts';artifacts.mkdir(parents=True)
            (artifacts/'USER-FEEDBACK.md').write_text('Initial guidance')
            (artifacts/'recovery-contract.json').write_text('{}')
            output=report.render(job,job/'review.html').read_text()
            self.assertIn('trial/artifacts/USER-FEEDBACK.md',output)
            self.assertIn('trial/artifacts/recovery-contract.json',output)

    def test_mixed_trial_job_renders_each_collected_contract(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'
            for name, observation in [('inventory', 'Reserve <Label Tape>'), ('crm', 'Open customer details')]:
                artifacts = job / name / 'artifacts'
                artifacts.mkdir(parents=True)
                (artifacts / 'acceptance-contract.json').write_text(json.dumps({'required': [{'observation': observation}]}))
            output = report.render(job, job / 'review.html').read_text()
            self.assertEqual(output.count('Human coverage checklist'), 2)
            self.assertIn('Reserve &lt;Label Tape&gt;', output)
            self.assertIn('Open customer details', output)
            self.assertNotIn('Ada', output)

    def test_acceptance_claims_stay_distinct_from_approval_and_are_escaped(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)/'job'; verifier=job/'trial/verifier';verifier.mkdir(parents=True)
            (verifier/'evaluation.json').write_text(json.dumps({'acceptance': {'contractId':'crm<test>', 'requirements':[{'claimedStatus':'claimed'},{'claimedStatus':'unmet'}], 'errors':['<gap>']}}))
            output=report.render(job,job/'review.html').read_text()
            self.assertIn('1/2 required checks claimed',output)
            self.assertIn('independent coverage approval pending',output)
            self.assertIn('crm&lt;test&gt;',output)
            self.assertIn('&lt;gap&gt;',output)

    def test_incomplete_trial_is_not_shown_as_success(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'; (job / 'trial').mkdir(parents=True)
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('Infrastructure incomplete or failed', output)
            self.assertIn('not performed', output)

    def test_agent_text_is_escaped_and_coverage_gate_visible(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'; evidence = job / 'trial/verifier';evidence.mkdir(parents=True)
            (evidence / 'evaluation.json').write_text(json.dumps({'overallStatus':'awaiting-human-coverage-review','coverageReview':'pending-human-review','errors':['<script>alert(1)</script>']}))
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('pending-human-review', output)
            self.assertIn('&lt;script&gt;alert(1)&lt;/script&gt;', output)
            self.assertNotIn('<script>alert(1)</script>', output)

    def test_agent_evaluation_cannot_impersonate_independent_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'; artifact = job / 'trial/artifacts/submission';artifact.mkdir(parents=True)
            (artifact / 'evaluation.json').write_text(json.dumps({'overallStatus':'FAKE SUCCESS','coverageReview':'approved'}))
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('Infrastructure incomplete or failed', output)
            self.assertNotIn('FAKE SUCCESS', output)

    def test_regeneration_preserves_the_jobs_original_recording(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job';job.mkdir()
            recording = job / 'original-recording.mp4';recording.write_bytes(b'historical input')
            report.render(job, job / 'review.html')
            self.assertEqual(recording.read_bytes(), b'historical input')

    def test_usage_distinguishes_unknown_cost_from_zero(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job';trial = job / 'trial';trial.mkdir(parents=True)
            (trial / 'result.json').write_text(json.dumps({'agent_result': {'n_input_tokens': 123, 'cost_usd': None}, 'agent_execution': {'started_at': '2026-12-04T12:00:00+00:00', 'finished_at': '2026-12-04T12:00:05+00:00'}}))
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('input tokens (includes cached): 123', output)
            self.assertIn('estimated cost USD (Harbor): not available', output)
            self.assertIn('Agent execution phase: 5s', output)

    def test_nested_playwright_failures_are_visible_and_escaped(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'; verifier = job / 'trial/verifier';verifier.mkdir(parents=True)
            (verifier / 'evaluation.json').write_text(json.dumps({'executions': [{'run': 1, 'passed': False}]}))
            (verifier / 'run-1.json').write_text(json.dumps({'suites': [{'specs': [{'tests': [{'results': [{'errors': [{'message': '<script>fake</script>'}]}]}]}]}]}))
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('Run 1: &lt;script&gt;fake&lt;/script&gt;', output)
            self.assertNotIn('<script>fake</script>', output)

    def test_evidence_links_follow_nested_report_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job';trial = job / 'trial';trial.mkdir(parents=True)
            (trial / 'questions.json').write_text('[]')
            output = report.render(job, Path(tmp) / 'reports/review.html').read_text()
            self.assertIn('../job/trial/questions.json', output)

    def test_briefing_cannot_be_applied_to_another_trial(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job';trial = job / 'trial';trial.mkdir(parents=True)
            (trial/'result.json').write_text(json.dumps({'id':'real-trial'}))
            brief = job/'briefing.json';brief.write_text(json.dumps({'trialId':'other-trial'}))
            output = job/'review.html';output.write_text('previous report')
            with self.assertRaises(ValueError): report.render(job, output)
            self.assertEqual(output.read_text(),'previous report')

    def test_agent_artifact_cannot_supply_the_reviewer_story(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp)/'job';artifact=job/'trial/artifacts/submission';artifact.mkdir(parents=True)
            (artifact/'briefing.json').write_text(json.dumps({'title':'FAKE NARRATIVE'}))
            output=report.render(job,job/'review.html').read_text()
            self.assertNotIn('FAKE NARRATIVE',output)
            self.assertIn('Original recording unavailable',output)
            self.assertNotIn('<video',output)
            self.assertIn('Human coverage checklist',output)

    def test_generic_summary_includes_failed_trials_after_a_pass(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job'
            for name,passed in [('first',True),('second',False)]:
                verifier=job/name/'verifier';verifier.mkdir(parents=True)
                (verifier/'evaluation.json').write_text(json.dumps({'automatedChecksPassed':passed,'executions':[{'run':1,'passed':passed}]}))
            output=report.render(job,job/'review.html').read_text()
            self.assertNotIn('The generated tests passed. Coverage still needs review.',output)
            self.assertIn('1/2</strong>',output)

    def test_briefing_rejects_control_ids_and_outside_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';trial=job/'trial';trial.mkdir(parents=True)
            (trial/'result.json').write_text(json.dumps({'id':'real-trial'}))
            outside=job/'outside.png';outside.write_bytes(b'not read as an image')
            for section in [{'id':'notes-file','title':'Bad'}, {'id':'lightbox','title':'Bad'}, {'id':'good','title':'Bad','images':[{'path':'outside.png'}]}]:
                brief=job/'briefing.json';brief.write_text(json.dumps({'trialId':'real-trial','sections':[section]}))
                with self.assertRaises(ValueError): report.render(job,job/'review.html')

    def test_reviewer_prose_is_escaped_and_feedback_keys_are_stable(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';trial=job/'trial';trial.mkdir(parents=True)
            (trial/'result.json').write_text(json.dumps({'id':'real-trial'}))
            brief={'trialId':'real-trial','title':'<script>bad</script>','lead':'Observed','takeaway':'__CHAPTERS__','sections':[{'id':'stopped','title':'Where','paragraphs':['<img src=x onerror=alert(1)>'],'code':[{'label':'Example code','text':'<script>snippet</script>'}]}]}
            (job/'briefing.json').write_text(json.dumps(brief))
            output=report.render(job,job/'review.html').read_text()
            self.assertNotIn('<script>bad</script>',output)
            self.assertIn('&lt;script&gt;bad&lt;/script&gt;',output)
            self.assertIn('data-trial="trial:stopped"',output)
            self.assertIn('__CHAPTERS__',output)
            self.assertIn('&lt;script&gt;snippet&lt;/script&gt;',output)
            self.assertNotIn('<script>snippet</script>',output)

    def test_import_errors_without_suites_are_visible_and_escaped(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';verifier=job/'trial/verifier';verifier.mkdir(parents=True)
            (verifier/'evaluation.json').write_text(json.dumps({'executions':[{'run':1,'passed':False}]}))
            (verifier/'run-1.json').write_text(json.dumps({'suites':[],'errors':[{'message':'Import failed: <script>bad</script>'},{'value':'Thrown value: <img src=x onerror=alert(1)>'}]}))
            output=report.render(job,job/'review.html').read_text()
            self.assertIn('Run 1: Import failed: &lt;script&gt;bad&lt;/script&gt;',output)
            self.assertIn('Run 1: Thrown value: &lt;img src=x onerror=alert(1)&gt;',output)
            self.assertNotIn('<script>bad</script>',output)

    def test_historical_saved_input_wins_over_a_changed_current_recording(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';artifacts=job/'trial/artifacts';(artifacts/'input').mkdir(parents=True)
            old=b'historical recording';current=Path(tmp)/'current.mp4';current.write_bytes(b'new recording')
            (artifacts/'input/demo-flow.mp4').write_bytes(old)
            (artifacts/'provenance.json').write_text(json.dumps({'videoSha256':hashlib.sha256(old).hexdigest()}))
            chosen,warning=report.recording_for_job(job,current)
            self.assertEqual(chosen.read_bytes(),old);self.assertFalse(warning)

    def test_changed_current_input_is_not_substituted_for_missing_history(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';artifacts=job/'trial/artifacts';artifacts.mkdir(parents=True)
            (artifacts/'provenance.json').write_text(json.dumps({'videoSha256':'0'*64}))
            current=Path(tmp)/'current.mp4';current.write_bytes(b'new recording')
            chosen,warning=report.recording_for_job(job,current)
            self.assertIsNone(chosen);self.assertIn('not been substituted',warning)
            output=report.render(job,job/'review.html').read_text()
            self.assertIn('Original recording unavailable',output);self.assertNotIn('<video',output)
            self.assertFalse((job/'original-recording.mp4').exists())

    def test_current_input_can_be_used_when_its_hash_matches_the_trial(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';artifacts=job/'trial/artifacts';artifacts.mkdir(parents=True)
            current=Path(tmp)/'current.mp4';current.write_bytes(b'correct input')
            (artifacts/'provenance.json').write_text(json.dumps({'videoSha256':hashlib.sha256(current.read_bytes()).hexdigest()}))
            chosen,warning=report.recording_for_job(job,current)
            self.assertEqual(chosen.read_bytes(),current.read_bytes());self.assertFalse(warning)

    def test_wrong_preserved_input_is_not_displayed_or_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';artifacts=job/'trial/artifacts';artifacts.mkdir(parents=True)
            (artifacts/'provenance.json').write_text(json.dumps({'videoSha256':'0'*64}))
            old=job/'original-recording.mp4';old.write_bytes(b'wrong historical copy')
            chosen,warning=report.recording_for_job(job)
            self.assertIsNone(chosen);self.assertIn('left untouched',warning)
            self.assertEqual(old.read_bytes(),b'wrong historical copy')

    def test_unverified_old_copy_is_not_accepted_without_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';job.mkdir()
            old=job/'original-recording.mp4';old.write_bytes(b'unverified earlier copy')
            chosen,warning=report.recording_for_job(job)
            self.assertIsNone(chosen);self.assertIn('left untouched',warning)
            output=report.render(job,job/'review.html').read_text()
            self.assertNotIn('<video',output)
            self.assertEqual(old.read_bytes(),b'unverified earlier copy')

    def test_saved_input_precedes_an_old_wrong_copy_without_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            job=Path(tmp)/'job';archive=job/'trial/artifacts/input';archive.mkdir(parents=True)
            saved=archive/'demo-flow.mp4';saved.write_bytes(b'authentic saved input')
            old=job/'original-recording.mp4';old.write_bytes(b'wrong prior copy')
            chosen,warning=report.recording_for_job(job)
            self.assertEqual(chosen,saved);self.assertFalse(warning)
            self.assertEqual(old.read_bytes(),b'wrong prior copy')

    def test_image_notes_follow_evidence_across_regeneration(self):
        import re

        def image_keys(output):
            return dict(re.findall(r'data-trial="(trial:stock:[^"]+)" data-revision="([a-f0-9]+)"', output))

        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'
            trial = job / 'trial'
            trial.mkdir(parents=True)
            (job / 'result.json').write_text('{"id":"job-id"}')
            (trial / 'result.json').write_text('{"id":"trial-id"}')
            (trial / 'before.png').write_bytes(b'before')
            (trial / 'after.png').write_bytes(b'after')
            before = {'id': 'before', 'path': 'trial/before.png'}
            after = {'id': 'after', 'path': 'trial/after.png'}
            section = {'id': 'stock', 'title': 'Stock', 'layout': 'comparison', 'images': [before, after]}
            briefing = {'trialId': 'trial-id', 'title': 'Report', 'lead': '', 'takeaway': '', 'sections': [section]}
            briefing_path = job / 'briefing.json'

            def regenerate(destination=job / 'review.html'):
                briefing_path.write_text(json.dumps(briefing))
                return report.render(job, destination).read_text()

            initial = regenerate()
            original = image_keys(initial)
            self.assertEqual(set(original), {'trial:stock:before', 'trial:stock:after'})
            self.assertIn('class="screen-comparison"', initial)
            section['images'].reverse()
            reordered = regenerate(job / 'regenerated.html')
            self.assertEqual(original, image_keys(reordered))
            self.assertEqual(re.search(r'data-report-id="([^"]+)"', initial).group(1),
                             re.search(r'data-report-id="([^"]+)"', reordered).group(1))

            (trial / 'after.png').write_bytes(b'different pixels')
            updated = image_keys(regenerate())
            self.assertEqual(original['trial:stock:before'], updated['trial:stock:before'])
            self.assertNotEqual(original['trial:stock:after'], updated['trial:stock:after'])
            after['highlight'] = {'x': 0, 'y': 0, 'width': 1, 'height': 1, 'imageWidth': 2, 'imageHeight': 2}
            highlighted = image_keys(regenerate())
            self.assertNotEqual(updated['trial:stock:after'], highlighted['trial:stock:after'])
            before['id'] = 'after'
            with self.assertRaisesRegex(ValueError, 'image IDs must be unique'):
                regenerate()

    def test_briefing_renders_the_same_resolved_image_used_for_its_revision(self):
        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'
            trial = job / 'trial'
            (trial / 'inside/sub').mkdir(parents=True)
            (trial / 'result.json').write_text('{"id":"trial-id"}')
            (trial / 'inside/evidence.png').write_bytes(b'valid evidence')
            (trial / 'alias').symlink_to('inside/sub', target_is_directory=True)
            outside = Path(tmp) / 'outside.png'
            outside.write_bytes(b'outside the job')
            (trial / 'evidence.png').symlink_to(outside)
            briefing = {'trialId': 'trial-id', 'title': 'Report', 'lead': '', 'takeaway': '',
                        'sections': [{'id': 'image', 'title': 'Image', 'images': [
                            {'id': 'capture', 'path': 'trial/alias/../evidence.png'},
                        ]}]}
            (job / 'briefing.json').write_text(json.dumps(briefing))
            output = report.render(job, job / 'review.html').read_text()
            self.assertIn('src="trial/inside/evidence.png"', output)
            self.assertNotIn('src="trial/evidence.png"', output)

    def test_report_id_survives_job_completion_and_trial_changes(self):
        import re

        with tempfile.TemporaryDirectory() as tmp:
            job = Path(tmp) / 'job'
            job.mkdir()
            trial = job / 'trial'
            trial.mkdir()

            def rendered_id(folder):
                page = report.render(folder, folder / 'review.html').read_text()
                return re.search(r'data-report-id="([a-f0-9]+)"', page).group(1)

            initial = rendered_id(job)
            (trial / 'result.json').write_text('{"id":"trial-one"}')
            self.assertEqual(initial, rendered_id(job))
            (job / 'result.json').write_text('{"id":"completed-job"}')
            extra = job / 'extra'
            extra.mkdir()
            (extra / 'result.json').write_text('{"id":"trial-two"}')
            self.assertEqual(initial, rendered_id(job))
            (trial / 'result.json').unlink()
            trial.rmdir()
            self.assertEqual(initial, rendered_id(job))
            moved = Path(tmp) / 'moved'
            job.rename(moved)
            self.assertEqual(initial, rendered_id(moved))

if __name__ == '__main__': unittest.main()
