"""Verify the image layers and run the local proxy with a mounted cap and a mock provider."""

import argparse
import json
import os
import subprocess
import tarfile
import tempfile
import uuid
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME_FILES = ("package.json", "shunt.js", "config.js", "credentials.js", "json.js", "policy.js", "routes.js", "proxy.js")


def docker(*args, env=None, stderr=None):
    return subprocess.check_output(["docker", *map(str, args)], text=True, env=env, stderr=stderr).strip()


def verify_file(layer, item, path, expected):
    if not item.isfile() or path not in expected:
        raise ValueError(f"Unexpected image layer entry: {path}")
    if layer.extractfile(item).read() != expected[path].read_bytes():
        raise ValueError(f"Image file differs from its public source: {path}")


def check_layer(bundle, member, expected, seen):
    with tarfile.open(fileobj=bundle.extractfile(member), mode="r|*") as layer:
        for item in layer:
            path = item.name.removeprefix("./").rstrip("/")
            if item.isdir() and path in ("", ".", "opt", "opt/shunt"):
                continue
            verify_file(layer, item, path, expected)
            seen.add(path)


def inspect_base():
    dockerfile = (ROOT / "docker/Dockerfile").read_text("utf-8")
    base = next(line.split()[1] for line in dockerfile.splitlines() if line.startswith("FROM "))
    try:
        inspected = docker("image", "inspect", base, stderr=subprocess.DEVNULL)
    except subprocess.CalledProcessError:
        # A BuildKit builder can cache the base without adding it to the local image store.
        docker("pull", base)
        inspected = docker("image", "inspect", base)
    return json.loads(inspected)[0]


def verify_base(image, token):
    base_info = inspect_base()
    info = json.loads(docker("image", "inspect", image))[0]
    base_layers = base_info["RootFS"]["Layers"]
    if info["RootFS"]["Layers"][:len(base_layers)] != base_layers:
        raise ValueError("Unexpected base image layers")
    if info["Config"]["Env"] != base_info["Config"]["Env"] or token in json.dumps(info):
        raise ValueError("Unexpected image configuration or embedded runtime credential")
    return len(base_layers)


def verify_image(image, temporary, token):
    inherited = verify_base(image, token)
    expected = {"opt/shunt/" + name: ROOT / "cli" / name for name in RUNTIME_FILES}
    expected["opt/shunt/LICENSE"] = ROOT / "LICENSE"
    archive = temporary / "image.tar"
    docker("image", "save", "--output", archive, image)
    seen = set()
    with tarfile.open(archive) as bundle:
        manifest, = json.load(bundle.extractfile("manifest.json"))
        for member in manifest["Layers"][inherited:]:
            check_layer(bundle, member, expected, seen)
    if seen != expected.keys():
        raise ValueError("Incomplete CLI application layer")


def container(stack, *args, env=None):
    container_id = docker("run", "--detach", *args, env=env)
    stack.callback(docker, "rm", "--force", container_id)
    return container_id


def run_proxy(image, temporary, token):
    rules = temporary / "rules.json"
    rules.write_text(json.dumps({"budget": {"capMicros": 1, "requestCostMicros": 1}}), "utf-8")
    probe = "/opt/shunt/probe.js"
    with ExitStack() as stack:
        network = docker("network", "create", "--internal", "shunt-smoke-" + uuid.uuid4().hex)
        stack.callback(docker, "network", "rm", network)
        mock = container(stack, "--network", network, "--network-alias", "provider", "--read-only", "--entrypoint", "node",
                         "-v", f"{ROOT / 'docker/test/probe.js'}:{probe}:ro",
                         "-v", f"{ROOT / 'contracts/fixtures-v1.json'}:/fixtures.json:ro",
                         "--env", "MOCK_TOKEN", image, probe, "serve", env={**os.environ, "MOCK_TOKEN": token})
        proxy = container(stack, "--network", network, "--network-alias", "proxy", "--read-only",
                          "-v", f"{rules}:/rules.json:ro", "--env", "OPENAI_API_KEY",
                          image, "--rules", "/rules.json", "--upstream", "http://provider:8000",
                          "--credential-from-env", "openai", env={**os.environ, "OPENAI_API_KEY": token})
        if docker("exec", proxy, "node", "-p", "process.getuid()") == "0":
            raise RuntimeError("Proxy is running as root")
        docker("exec", mock, "node", probe, "verify")
        docker("stop", "--time", "5", proxy)
        if docker("wait", proxy) != "0":
            raise RuntimeError("Proxy did not exit cleanly on SIGTERM")
        if token in docker("logs", proxy, stderr=subprocess.STDOUT):
            raise RuntimeError("Proxy logged the runtime credential")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", help="Local image tag built from this distribution")
    image = parser.parse_args().image
    with tempfile.TemporaryDirectory() as work:
        temporary = Path(work)
        token = "fixture-" + uuid.uuid4().hex
        verify_image(image, temporary, token)
        run_proxy(image, temporary, token)
    print("Application layers verified. Mock request passed, mounted cap returned 429, proxy exited 0.")


if __name__ == "__main__":
    main()
