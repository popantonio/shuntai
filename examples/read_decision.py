"""Print the client-visible outcome of a recorded HTTP exchange."""

import argparse
import json
from pathlib import Path


def main():
    fixture = Path(__file__).resolve().parents[1] / "contracts" / "fixtures-v1.json"
    cases = json.loads(fixture.read_text(encoding="utf-8"))["cases"]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", nargs="?", choices=cases, default="budget-exceeded")
    response = cases[parser.parse_args().case]["response"]
    error = response.get("body", {}).get("error")
    print(f"HTTP {response['status']}", error["code"] if error else response["headers"]["content-type"])
    if error:
        print(error["message"])


if __name__ == "__main__":
    main()
