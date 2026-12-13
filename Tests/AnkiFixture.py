"""Loopback-only AnkiConnect fixture. Never connects to a real collection."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import json, sys

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        action, params = payload["action"], payload["params"]
        server = self.server
        assert payload["key"] == "fixture"
        if action == "findCards": result = [30]
        elif action == "cardsInfo":
            result = [{"cardId":30,"note":20,"deckName":"Biology","modelName":"Basic","queue":0,
                "fields":{"Front":{"value":"A"},"Back":{"value":server.answer}}}]
        elif action == "notesInfo": result = [{"noteId":20,"tags":[]}]
        elif action == "getReviewsOfCards": result = {"30":[]}
        elif action == "updateNoteFields":
            assert params["note"]["id"] == 20
            server.answer = params["note"]["fields"]["Back"]
            result = None
        else: raise ValueError(action)
        data = json.dumps({"error":None,"result":result}).encode()
        self.send_response(200)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(data)))
        self.end_headers()
        self.wfile.write(data)

with HTTPServer(("127.0.0.1",0),Handler) as server:
    server.answer = "B"
    Path(sys.argv[1]).write_text(str(server.server_port))
    server.serve_forever()
