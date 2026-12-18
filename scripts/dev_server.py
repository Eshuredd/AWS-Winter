"""Local server for web/ that never lets the browser cache (module imports otherwise stick to old versions).
Run: python3 scripts/dev_server.py  ->  http://localhost:8000"""
import functools
import http.server
import os

WEB = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web")


class NoCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


http.server.ThreadingHTTPServer(("127.0.0.1", 8000), functools.partial(NoCache, directory=WEB)).serve_forever()
