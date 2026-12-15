"""NBA Pregame Stats.

    python run.py update          refresh the current season's data
    python run.py build           render the static site into site/
    python run.py serve           preview site/ at http://localhost:8000
    python run.py validate        compare our possession counts with ESPN's (2026-27 on)
"""
import argparse
import functools
import http.server

from pregame import config, data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["update", "build", "serve", "validate"])
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    if args.command == "update":
        data.update()
    elif args.command == "build":
        from pregame import build
        build.build()
    elif args.command == "validate":
        from pregame.leagues import LEAGUES
        for lg in LEAGUES.values():
            data.validate(data.current_season(lg), lg)
    else:
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(config.SITE))
        print(f"Serving {config.SITE} at http://localhost:{args.port}")
        http.server.ThreadingHTTPServer(("", args.port), handler).serve_forever()


if __name__ == "__main__":
    main()
