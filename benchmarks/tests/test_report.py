import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location('report', Path(__file__).parents[1] / 'report.py')
report = importlib.util.module_from_spec(spec)
spec.loader.exec_module(report)

class ReportTests(unittest.TestCase):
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

if __name__ == '__main__': unittest.main()
