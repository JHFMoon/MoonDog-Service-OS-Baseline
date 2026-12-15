#!/usr/bin/env python3
"""Serve a prepared synthetic PWA preview on loopback for browser acceptance."""
import argparse
import functools
import http.server
import mimetypes
from pathlib import Path


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("root",type=Path)
    parser.add_argument("--port",type=int,default=4173)
    args=parser.parse_args()
    root=args.root.resolve(strict=True)
    if not (root/"site-version.json").is_file() or not (root/"web-preview/index.html").is_file():
        raise SystemExit("Preview root is missing its receipt or browser entry point")
    mimetypes.add_type("text/javascript", ".mjs")
    handler=functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root))
    server=http.server.ThreadingHTTPServer(("127.0.0.1",args.port),handler)
    server.serve_forever()


if __name__=="__main__":
    main()
