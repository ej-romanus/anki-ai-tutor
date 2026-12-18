"""Tools > Socratic Review > Use on your phone: a QR code to open the
session page on a phone, and how to keep it on the home screen."""

from __future__ import annotations

import html
import json
from typing import Any, Callable

from aqt.qt import QDialog, QHBoxLayout, QPushButton, QVBoxLayout, QWidget
from aqt.utils import askUser, tooltip
from aqt.webview import AnkiWebView

from .osinfo import COMPUTER, IS_WINDOWS
from .window import read_web

PAGE = """
<div class="wrap">
  <div id="qr"></div>
  <div class="text">
    <h2>Use Socratic Review on your phone</h2>
    <ol>
      <li>Connect your phone to the same Wi-Fi as this %(computer)s.</li>
      <li>Scan this code with the Camera app and open the link in Safari.</li>
      <li>In Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>, to keep it as an app.</li>
    </ol>
    <p class="muted">The tutor runs here, through Claude Code on this %(computer)s, so Anki needs to stay
    open and the %(computer)s awake. Grades go into this collection; when you end a session on the phone,
    Anki syncs it to AnkiWeb.</p>%(firewall)s
    <p class="muted">Away from home: install Tailscale on the %(computer)s and the phone, then use the %(computer)s's
    Tailscale address in place of the one below.</p>
    <div class="links">%(links)s</div>
  </div>
</div>
"""

CSS = """
body { font: 14px/1.5 -apple-system, "Segoe UI", system-ui, sans-serif; margin: 0; padding: 20px 24px; }
.wrap { display: flex; gap: 24px; align-items: flex-start; }
#qr { flex: none; background: #fff; border-radius: 10px; overflow: hidden; }
#qr svg, #qr img { display: block; width: 240px; height: 240px; }
h2 { margin: 0 0 8px; font-size: 18px; }
ol { padding-left: 20px; margin: 0 0 10px; }
.muted { opacity: .7; font-size: 13px; margin: 6px 0; }
.links { margin-top: 10px; font-size: 12.5px; word-break: break-all; }
.links code { user-select: all; }
.err { color: #d94848; }
"""


class PhoneDialog(QDialog):
    def __init__(self, parent: QWidget, state: Callable[[], dict[str, Any]], new_link: Callable[[], None],
                 set_lan: Callable[[bool], None]) -> None:
        super().__init__(parent)
        self.state = state
        self.new_link = new_link
        self.set_lan = set_lan
        self.setWindowTitle("Socratic Review on your phone")
        self.resize(720, 430)
        layout = QVBoxLayout(self)
        self.web = AnkiWebView(parent=self, title="socratic phone")
        layout.addWidget(self.web)
        row = QHBoxLayout()
        reset = QPushButton("New link (signs out phones)")
        reset.clicked.connect(self._reset)
        self.lan = QPushButton()
        self.lan.clicked.connect(self._toggle_lan)
        row.addWidget(self.lan)
        close = QPushButton("Done")
        close.clicked.connect(self.accept)
        row.addWidget(reset)
        row.addStretch(1)
        row.addWidget(close)
        layout.addLayout(row)
        self.finished.connect(lambda _: self.web.cleanup())
        self._render()

    def _render(self) -> None:
        st = self.state()
        self.lan.setText("Only this %s" % COMPUTER if st.get("lan") else "Let phones connect")
        self.lan.setEnabled(bool(st["enabled"]))
        if st["enabled"] and st["running"] and not st.get("lan"):
            body = ("<h2>Use Socratic Review on your phone</h2>"
                    f"<p>For safety, the phone server only answers this {COMPUTER} until you let phones in.</p>"
                    f"<p>Press <b>Let phones connect</b> to allow phones on the same Wi-Fi (or Tailscale) "
                    f"that have the link. Anyone without the link still can't get in.</p>")
            self.web.stdHtml(body, css=[], js=[], head=f"<style>{CSS}</style>", context=self)
            return
        if not st["enabled"]:
            body = "<p>Phone access is off. Turn on <code>phone_access</code> in the add-on's config, then restart Anki.</p>"
            script = ""
        elif not st["running"]:
            body = f"<p class='err'>{html.escape(st['error'] or 'The phone server is not running.')}</p>"
            script = ""
        else:
            links = "".join(f"<div><code>{html.escape(u)}</code></div>" for u in st["links"])
            firewall = ("\n    <p class=\"muted\">If the phone can't connect, allow Anki through Windows Firewall "
                        "on private networks (Windows asks the first time).</p>") if IS_WINDOWS else ""
            body = PAGE % {"links": "Or type one of these links:" + links, "computer": COMPUTER, "firewall": firewall}
            script = (read_web("qrcode.js") + "\n(function(){var q=qrcode(0,'M');q.addData(%s);q.make();"
                      "document.getElementById('qr').innerHTML=q.createSvgTag({cellSize:6,margin:24,scalable:true});})();"
                      % json.dumps(st["links"][0]))
        self.web.stdHtml(body + (f"<script>{script}</script>" if script else ""), css=[], js=[],
                         head=f"<style>{CSS}</style>", context=self)

    def _toggle_lan(self) -> None:
        on = not self.state().get("lan")
        if on and not askUser(f"Let phones on this network reach Socratic Review on this {COMPUTER}? "
                              "They still need the link (it carries a secret).", parent=self):
            return
        self.set_lan(on)
        self._render()

    def _reset(self) -> None:
        if askUser("Make a new link? Phones using the old one will need to scan the new code.", parent=self):
            self.new_link()
            self._render()
            tooltip("New link made.", parent=self)
