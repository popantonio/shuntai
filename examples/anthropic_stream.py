"""Stream an Anthropic message through Shunt and handle the first policy decision."""

import os
import sys

import anthropic
from shuntai import Shunt, get_shunt_decision


def main() -> int:
    shunt = Shunt(
        os.environ["SHUNT_BASE_URL"],  # e.g. http://127.0.0.1:8787/anthropic
        tenant_id=os.environ["SHUNT_TENANT_ID"],
        agent_id=os.environ["SHUNT_AGENT_ID"],
    )
    with anthropic.Anthropic(
        base_url=shunt.base_url, http_client=shunt.http_client(),
        api_key=os.environ["ANTHROPIC_API_KEY"], max_retries=0,
    ) as client:
        try:
            with client.messages.stream(
                model=os.environ["ANTHROPIC_MODEL"], max_tokens=32,
                messages=[{"role": "user", "content": "Hello"}],
            ) as stream:
                for text in stream.text_stream:
                    print(text, end="", flush=True)
            print()
            return 0
        except anthropic.APIStatusError as error:
            decision = get_shunt_decision(error)
            if decision:
                print(f"Shunt HTTP {decision.status} {decision.code}", file=sys.stderr)
                return 2
            if isinstance(error, anthropic.RateLimitError):
                print(f"Anthropic rate limit (HTTP {error.status_code})", file=sys.stderr)
                return 3
            raise


if __name__ == "__main__":
    sys.exit(main())
