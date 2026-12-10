"""Wire types for the JSON body of an HTTP policy denial."""

from dataclasses import dataclass
from typing import Literal, TypedDict

DecisionCode = Literal["shunt_budget_exceeded", "shunt_loop_detected", "shunt_agent_killed"]


class ShuntError(TypedDict):
    code: DecisionCode
    message: str


class ShuntDenialBody(TypedDict):
    error: ShuntError


@dataclass(frozen=True)
class ShuntDecision:
    status: Literal[429, 451]
    code: DecisionCode
    message: str


def parse_shunt_decision(status: int, body: object) -> ShuntDecision | None:
    """Decode a local denial from its HTTP status and parsed JSON body."""
    error = body.get("error") if isinstance(body, dict) else None
    if not isinstance(error, dict):
        return None
    code, message = error.get("code"), error.get("message")
    if not isinstance(message, str):
        return None
    if status == 451 and code == "shunt_agent_killed":
        return ShuntDecision(451, code, message)
    if status == 429 and code in ("shunt_budget_exceeded", "shunt_loop_detected"):
        return ShuntDecision(429, code, message)
    return None


def get_shunt_decision(exception: BaseException) -> ShuntDecision | None:
    """Recognize a native OpenAI or Anthropic status error without reading a stream."""
    status = getattr(exception, "status_code", None)
    if not isinstance(status, int):
        return None
    body = getattr(exception, "body", None)
    return parse_shunt_decision(status, body) or parse_shunt_decision(status, {"error": body})
