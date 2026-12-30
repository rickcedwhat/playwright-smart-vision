import html
import http.client
import importlib.util
import json
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parents[1] / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


report = module('report')
service = module('serve-report')


class FeedbackTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.job = Path(tmp.name).resolve()
        trial = self.job / 'crm'
        trial.mkdir()
        (trial / 'result.json').write_text('{"id": "aaa"}')
        (trial / 'private.json').write_text('{}')
        (trial / 'questions.json').symlink_to(trial / 'private.json')
        self.page = report.render(self.job, self.job / 'review.html')
        self.server = service.serve(self.page, 0)
        self.addCleanup(self.server.server_close)
        thread = threading.Thread(target=self.server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(self.server.shutdown)
        self.sidecar = self.server.report.sidecar
        self.initial = self.get()
        self.data = self.initial['data']
        self.note = dict(anchor='crm:outcome', label='Outcome', text='Check <script>alert(1)</script>',
                         revision=dict(self.server.report.active)['crm:outcome'], replies=[])
        self.data['notes'].append(self.note)
        self.headers = {'Origin': self.server.origin, 'X-Report-Token': self.initial['token'],
                        'Content-Type': 'application/json', 'If-Match': self.initial['version']}

    def request(self, path='/', headers=None, body=None):
        conn = http.client.HTTPConnection(self.server.host, timeout=3)
        try:
            conn.request('GET' if body is None else 'POST', path, body, headers or {})
            result = conn.getresponse()
            return result.status, result.read()
        finally:
            conn.close()

    def get(self):
        status, page = self.request()
        self.assertEqual(status, 200)
        attr = re.search('data-local-feedback="([^"]+)"', page.decode()).group(1)
        return json.loads(html.unescape(attr))

    def post(self, headers=None):
        return self.request('/feedback', headers or self.headers, json.dumps(self.data))[0]

    def test_round_trip_and_stale_file(self):
        self.note['replies'].append(dict(author='reviewer', text='Follow-up', state='needs-context'))
        self.assertEqual(self.post(), 200)
        saved = self.get()
        self.assertNotIn(b'<script>alert(1)</script>', self.request()[1])
        self.assertEqual(saved['data'], json.loads(self.sidecar.read_text()))
        self.assertEqual(saved['data']['notes'][0]['status'], 'current')
        self.note['replies'].clear()
        self.assertEqual(self.post(), 409)
        self.headers['If-Match'] = saved['version']
        self.assertEqual(self.post(), 400)
        self.assertEqual(self.get(), saved)
        self.page.write_text(self.page.read_text() + '\n')
        self.assertEqual(self.post(), 412)
        self.assertEqual(self.request()[0], 409)

    def test_feedback_snapshot_requires_current_server_and_report(self):
        headers = {'X-Report-Token': self.initial['token']}
        self.assertEqual(self.request('/feedback')[0], 403)
        self.assertEqual(self.request('/feedback', {'X-Report-Token': 'wrong'})[0], 403)
        self.assertEqual(self.request('/feedback', {**headers, 'Origin': 'null'})[0], 403)
        self.assertEqual(self.post(), 200)
        status, body = self.request('/feedback', headers)
        self.assertEqual(status, 200)
        expected = self.get()
        del expected['token']
        self.assertEqual(json.loads(body), expected)
        self.page.write_text(self.page.read_text() + '\n')
        self.assertEqual(self.request('/feedback', headers)[0], 412)

    def test_invalid_manual_reply_ports_never_reach_the_browser(self):
        for port in ('bogus', '99999'):
            with self.subTest(port=port):
                self.note['replies'] = [dict(author='agent', text='Test', state='open',
                                             link=f'https://example.org:{port}/')]
                self.assertEqual(self.post(), 400)
                self.assertFalse(self.sidecar.exists())
                raw = json.dumps(self.data)
                self.sidecar.write_text(raw)
                self.assertEqual(self.request()[0], 500)
                self.assertEqual(self.sidecar.read_text(), raw)
                self.sidecar.unlink()

    def test_concurrent_writers(self):
        with ThreadPoolExecutor(2) as pool:
            codes = list(pool.map(lambda _: self.post(), range(2)))
        self.assertEqual(sorted(codes), [200, 409])

    def test_crashed_writer_releases_its_lock(self):
        # Terminate inside the context manager so Python cannot run cleanup.
        script = """
import os, runpy, sys
from pathlib import Path
report = runpy.run_path(sys.argv[1])['Report'](Path(sys.argv[2]))
with report.writing():
    os._exit(27)
"""
        result = subprocess.run([sys.executable, '-c', script, service.__file__, str(self.page)], timeout=10)
        self.assertEqual(result.returncode, 27)
        with service.serve(self.page, 0):
            self.assertEqual(self.post(), 200)

    def test_regeneration_marks_changed_evidence_stale_on_disk(self):
        self.assertEqual(self.post(), 200)
        (self.job / 'briefing.json').write_text(json.dumps(dict(
            trialId='aaa', title='Different conclusion', lead='', takeaway='', sections=[])))
        report.render(self.job, self.page)
        with service.serve(self.page, 0):
            stored = json.loads(self.sidecar.read_text())
            self.assertEqual(stored['notes'][0]['status'], 'stale')
            self.assertEqual(stored['notes'][0]['text'], self.note['text'])
        self.assertEqual(self.post(), 412)

    def test_preserve_invalid_or_unrelated_files(self):
        self.sidecar.write_text('{broken')
        self.assertEqual(self.post(), 400)
        self.assertEqual(self.sidecar.read_text(), '{broken')
        self.sidecar.unlink()
        self.sidecar.symlink_to(self.job / 'crm/private.json')
        self.assertEqual(self.post(), 400)
        self.assertEqual(self.sidecar.read_text(), '{}')

    def test_boundaries(self):
        self.assertEqual(self.server.server_address[0], '127.0.0.1')
        self.assertEqual(self.request('/crm/result.json')[0], 200)
        self.assertEqual(self.post({**self.headers, 'Origin': 'null'}), 403)
        self.assertEqual(self.request(headers={'Host': 'other.test'})[0], 403)
        for path in ['/crm/private.json', '/crm/questions.json', '/crm/', '/review.html', '/%2e%2e/secret.json']:
            self.assertEqual(self.request(path)[0], 404)
        for key in ('Origin', 'Content-Type', 'X-Report-Token', 'Host'):
            self.assertEqual(self.post({**self.headers, key: 'https://other.test'}), 403)
        self.assertEqual(self.post({k:v for k, v in self.headers.items() if k != 'Origin'}), 403)
        self.assertEqual(self.request('/feedback', {**self.headers, 'Content-Length': str(service.LIMIT + 1)}, '')[0], 413)
        self.assertFalse(self.sidecar.exists())

    def test_schema(self):
        for field in ['reportId', 'reportRevision', 'schemaVersion', 'notes']:
            invalid = {**self.data, field: 'wrong'}
            self.assertEqual(self.request('/feedback', self.headers, json.dumps(invalid))[0], 400)
        self.data['notes'].append(self.note)
        self.assertEqual(self.post(), 400)
        self.data['notes'].pop()
        self.note['replies'].append(dict(author='agent', text='Test', state='open', link='javascript:alert(1)'))
        self.assertEqual(self.post(), 400)
        self.assertFalse(self.sidecar.exists())
