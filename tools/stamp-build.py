"""Stamp a new build onto index.html, so browsers cannot keep old files.

    python tools/stamp-build.py

GitHub Pages lets a browser reuse every file for 10 minutes
(cache-control: max-age=600), and the Quest browser keeps that cache across
headset restarts — so after a push the headset could go on running the old
JavaScript. This gives every local script and stylesheet a new URL per build:

    <script src="js/zone-c.js?v=20261128-1215">

A changed URL is a new file to the browser, so the new build is always fetched.
The same stamp goes into <meta name="build"> and onto the loading screen
(#build-stamp), so you can see at a glance which build the headset is running.
For the page itself, open it with anything new on the end (…/zone-a/?1, ?2…).

Run it before each commit that should reach the headset.
"""

import datetime
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / "index.html"


def main():
    build = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d-%H%M")
    html = INDEX.read_text(encoding="utf-8")

    # Every local js/ and css/ reference, with or without an old stamp.
    html, refs = re.subn(
        r'(src|href)="((?:js|css)/[^"?]+\.(?:js|css))(?:\?v=[^"]*)?"',
        lambda m: f'{m.group(1)}="{m.group(2)}?v={build}"',
        html,
    )
    html, metas = re.subn(
        r'<meta name="build" content="[^"]*" />',
        f'<meta name="build" content="{build}" />',
        html,
    )
    html, labels = re.subn(
        r'(<p class="build" id="build-stamp">)[^<]*(</p>)',
        rf"\g<1>build {build}\g<2>",
        html,
    )
    if not (metas and labels):
        sys.exit("stamp-build: <meta name=\"build\"> or #build-stamp missing in index.html")
    INDEX.write_text(html, encoding="utf-8")
    print(f"build {build}: {refs} script/stylesheet references stamped")


if __name__ == "__main__":
    main()
