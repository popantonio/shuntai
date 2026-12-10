"""Loopback replay of the public, language-independent HTTP fixtures."""

import json
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread

FIXTURES = json.loads((Path(__file__).resolve().parents[3] / "contracts/fixtures-v1.json").read_text("utf-8"))


class Exchange:
    def __init__(self, case):
        self.request = FIXTURES["requests"][case["request"]]
        self.response = case["response"]
        self.received = []
        self.finish_stream = Event()
        self.stream_timed_out = False

    def stream(self, writer):
        first, last = self.response["chunks"]
        writer.write(first.encode())
        writer.flush()
        self.stream_timed_out = not self.finish_stream.wait(5)
        writer.write(last.encode())


@contextmanager
def gateway(case_name):
    exchange = Exchange(FIXTURES["cases"][case_name])

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            exchange.received.append((self.path, self.headers, body))
            self.send_response(exchange.response["status"])
            for name, value in exchange.response["headers"].items():
                self.send_header(name, value)
            self.end_headers()
            if "chunks" in exchange.response:
                exchange.stream(self.wfile)
            else:
                self.wfile.write(json.dumps(exchange.response["body"]).encode())

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}", exchange
        finally:
            exchange.finish_stream.set()
            server.shutdown()
            thread.join()
