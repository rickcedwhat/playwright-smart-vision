"""Serve one trusted, generated benchmark report and its local review notes."""
import argparse
from contextlib import contextmanager
import hashlib
import html
import json
import os
import re
import secrets
import shutil
import tempfile
import threading
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

LIMIT = 2 * 1024 * 1024
TYPES = {'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
         '.webp': 'image/webp', '.mp4': 'video/mp4', '.zip': 'application/zip',
         '.json': 'application/json', '.jsonl': 'text/plain', '.md': 'text/plain'}


def require(condition):
    if not condition:
        raise ValueError('Invalid report or feedback file')


class Report(HTMLParser):
    """Only expose evidence explicitly referenced by the selected report."""
    def __init__(self, path):
        super().__init__()
        self.path = path
        self.sidecar = path.with_suffix('.feedback.json')
        self.source = path.read_text(encoding='utf-8')
        self.active = set()
        self.assets = set()
        self.identity = self.revision = None
        self.feed(self.source)
        self.close()
        require(self.identity and self.revision and self.active and 'dataset.localFeedback' in self.source)

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'main':
            self.identity = values.get('data-report-id')
            self.revision = values.get('data-report-revision')
        if tag == 'textarea' and 'data-revision' in values:
            self.active.add((values['data-trial'], values['data-revision']))
        if tag not in ('a', 'img', 'video'):
            return
        for name in ('src', 'href', 'poster'):
            ref = values.get(name, '')
            if not ref or ref.startswith(('data:', '#', '/')):
                continue
            part = urlsplit(ref)
            filename = unquote(part.path)
            path = Path(filename)
            if not part.scheme and not path.is_absolute() and '..' not in path.parts and path.suffix.lower() in TYPES:
                self.assets.add(filename)

    def asset(self, name):
        if name not in self.assets:
            return None
        path = self.path.parent / name
        if (path.resolve() != path or not path.is_file() or path == self.sidecar
                or path.stat().st_nlink != 1):
            return None
        return path

    def validate(self, data):
        require(isinstance(data, dict) and data.get('schemaVersion') == 3
                and data.get('reportId') == self.identity and isinstance(data.get('notes'), list))
        notes = {}
        for note in data['notes']:
            require(isinstance(note, dict) and isinstance(note.get('label'), str)
                    and isinstance(note.get('text'), str) and note['text'].strip()
                    and isinstance(note.get('anchor'), str) and note['anchor'].strip()
                    and isinstance(note.get('revision'), str) and re.fullmatch('legacy|[0-9a-f]{64}', note['revision'])
                    and isinstance(note.get('replies'), list))
            key = (note['anchor'], note['revision'])
            require(key not in notes)
            for reply in note['replies']:
                require(isinstance(reply, dict) and reply.get('author') in ('agent', 'reviewer')
                        and reply.get('state') in ('open', 'addressed', 'needs-context')
                        and isinstance(reply.get('text'), str) and reply['text'].strip())
                if 'link' in reply:
                    require(isinstance(reply['link'], str))
                    link = urlsplit(reply['link'])
                    require(link.scheme == 'https' and link.hostname and link.username is None)
                    # urlsplit validates nonnumeric and out-of-range ports only on access.
                    _ = link.port
                    require(not any(char.isspace() for char in link.hostname))
            note['status'] = 'current' if key in self.active else 'stale'
            notes[key] = note
        return notes

    def snapshot(self):
        require(not self.sidecar.is_symlink())
        if self.sidecar.exists():
            require(self.sidecar.is_file() and self.sidecar.stat().st_nlink == 1 and self.sidecar.stat().st_size <= LIMIT)
            raw = self.sidecar.read_bytes()
            data = json.loads(raw)
            self.validate(data)
        else:
            raw = b''
            data = dict(schemaVersion=3, reportId=self.identity, notes=[])
        data['reportRevision'] = self.revision
        return dict(version=hashlib.sha256(raw).hexdigest(), data=data)

    @contextmanager
    def writing(self):
        # Keep one stable inode across atomic sidecar replacements. Closing the
        # descriptor releases the OS lock, including on process termination.
        lock = self.sidecar.with_suffix('.json.lock')
        require(not lock.is_symlink())
        with lock.open('a+b') as handle:
            if os.name == 'nt':
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX)
            yield

    def save(self, data, previous):
        current = self.validate(data)
        require(data.get('reportRevision') == self.revision)
        # Archive and answered discussions may gain replies, never lose history.
        for key, old in self.validate(previous).items():
            if old['replies'] or key not in self.active:
                require(key in current and current[key]['text'] == old['text']
                        and current[key]['replies'][:len(old['replies'])] == old['replies'])
        raw = (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode()
        require(len(raw) <= LIMIT)
        with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as f:
            temp = Path(f.name)
            try:
                f.write(raw)
                f.flush()
                os.fsync(f.fileno())
                f.close()
                os.replace(temp, self.sidecar)
            finally:
                temp.unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data=b'', content_type='text/plain'):
        self.send_response(code)
        self.send_header('Content-Type', content_type)
        if isinstance(data, bytes):
            self.send_header('Content-Length', str(len(data)))
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'same-origin')
        self.send_header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
                         "script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; "
                         "media-src 'self'; img-src 'self' data:; form-action 'none'")
        self.end_headers()
        if isinstance(data, bytes):
            self.wfile.write(data)
        else:
            shutil.copyfileobj(data, self.wfile)

    def allowed(self):
        return (self.headers.get('Host') == self.server.host
                and self.headers.get('Origin', self.server.origin) == self.server.origin)

    def do_GET(self):
        if not self.allowed():
            return self.reply(403)
        report = self.server.report
        try:
            if self.path == '/feedback':
                if self.headers.get('X-Report-Token') != self.server.token:
                    return self.reply(403)
                if report.path.read_text(encoding='utf-8') != report.source:
                    return self.reply(412)
                return self.reply(200, json.dumps(report.snapshot()).encode(), 'application/json')
            if self.path == '/':
                if report.path.read_text(encoding='utf-8') != report.source:
                    return self.reply(409, b'Report changed. Restart the report server.')
                snapshot = dict(token=self.server.token, **report.snapshot())
                attr = html.escape(json.dumps(snapshot), quote=True)
                page = report.source.replace('<main ', f'<main data-local-feedback="{attr}" ', 1)
                return self.reply(200, page.encode(), 'text/html; charset=utf-8')
            asset = report.asset(unquote(urlsplit(self.path).path[1:]))
            if asset:
                with asset.open('rb') as f:
                    return self.reply(200, f, TYPES[asset.suffix.lower()])
            self.reply(404)
        except (OSError, ValueError):
            self.reply(500, b'Cannot read report or feedback file. Check the original files before continuing.')

    def do_POST(self):
        if (self.path != '/feedback' or not self.allowed() or self.headers.get('Origin') != self.server.origin
                or self.headers.get('X-Report-Token') != self.server.token
                or self.headers.get_content_type() != 'application/json'):
            return self.reply(403)
        report = self.server.report
        try:
            length = int(self.headers.get('Content-Length', '-1'))
            if not 0 < length <= LIMIT:
                return self.reply(413)
            data = json.loads(self.rfile.read(length))
            with self.server.lock, report.writing():
                if report.path.read_text(encoding='utf-8') != report.source:
                    return self.reply(412)
                before = report.snapshot()
                if self.headers.get('If-Match') != before['version']:
                    return self.reply(409, json.dumps(before).encode(), 'application/json')
                report.save(data, before['data'])
                after = report.snapshot()
            self.reply(200, json.dumps(after).encode(), 'application/json')
        except (ValueError, RecursionError):
            self.reply(400)
        except OSError:
            self.reply(500)


def serve(path, port):
    report = Report(path.resolve())
    with report.writing():
        snapshot = report.snapshot()
        # Regeneration can change evidence statuses without a new human edit.
        if report.sidecar.exists() and json.loads(report.sidecar.read_bytes()) != snapshot['data']:
            report.save(snapshot['data'], snapshot['data'])
    server = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    server.host = f'127.0.0.1:{server.server_port}'
    server.origin = 'http://' + server.host
    server.report = report
    server.token = secrets.token_hex(32)
    server.lock = threading.Lock()
    return server


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('report', type=Path)
    parser.add_argument('--port', type=int, default=2031)
    args = parser.parse_args()
    with serve(args.report, args.port) as server:
        print(f'{server.origin}/\nLocal feedback: {server.report.sidecar}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
