"""Run the RP fixture with the Linux WebKitGTK runtime in an ephemeral view."""
from pathlib import Path
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import GLib, Gtk, WebKit2

context = WebKit2.WebContext.new_ephemeral()
view = WebKit2.WebView.new_with_context(context)
view.get_settings().set_allow_file_access_from_file_urls(True)
result = "FAIL timeout"


def finished(webview, _):
    global result
    title = webview.get_title() or ""
    if title.startswith(("PASS ", "FAIL ")):
        result = title
        Gtk.main_quit()


view.connect("notify::title", finished)
GLib.timeout_add_seconds(15, Gtk.main_quit)
view.load_uri(Path(__file__).with_name("rp-browser.html").resolve().as_uri())
Gtk.main()
print("WebKitGTK", result)
raise SystemExit(0 if result.startswith("PASS ") else 1)
