"""Build a self-contained development timeline using Git and the GitHub REST API."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
KINDS = ["Commit", "Push", "Merge", "Check", "Deploy"]


def epoch(value):
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp())


def event(kind, timestamp, title, detail, sha="", url=""):
    return dict(kind=kind, t=timestamp, title=title, detail=detail, sha=sha or "", url=url or "")


def git_rows(repo_url, branch):
    fmt = "%H%x00%ct%x00%an%x00%s%x00"
    raw = subprocess.check_output(["git", "log", "-z", "-n", "300", f"--format={fmt}", "HEAD"])
    rows = []
    for record in raw.decode("utf-8", "replace").strip("\0").split("\0\0"):
        sha, when, author, subject = record.split("\0", 3)
        rows.append(event("Commit", int(when), subject, f"{author} · {branch}", sha, f"{repo_url}/commit/{sha}"))
    return rows


class GitHub:
    def __init__(self, repo):
        self.url = f"https://api.github.com/repos/{repo}/"
        self.headers = {"Accept": "application/vnd.github+json", "User-Agent": "adr-project-trace"}
        if os.environ.get("GITHUB_TOKEN"):
            self.headers["Authorization"] = "Bearer " + os.environ["GITHUB_TOKEN"]
        self.warnings = []

    def pages(self, path, limit, key=None):
        result = []
        separator = "&" if "?" in path else "?"
        for page in range(1, limit + 1):
            request = Request(f"{self.url}{path}{separator}per_page=100&page={page}", headers=self.headers)
            try:
                with urlopen(request, timeout=18) as response:
                    data = json.load(response)
                    next_page = 'rel="next"' in response.headers.get("Link", "")
            except (HTTPError, URLError, TimeoutError, OSError) as err:
                self.warnings.append(f"{path.split('?')[0]} could not be retrieved ({err}). Coverage is partial.")
                break
            result.extend(data[key] if key else data)
            if not next_page:
                break
        return result


def collect(repo, branch):
    base = f"https://github.com/{repo}"
    api = GitHub(repo)
    rows = git_rows(base, branch)
    sources = [("events", 3, None), ("actions/runs", 3, "workflow_runs"),
               ("pulls?state=closed&sort=updated&direction=desc", 2, None), ("deployments", 1, None)]
    with ThreadPoolExecutor(max_workers=4) as pool:
        activity, runs, prs, deployments = pool.map(lambda args: api.pages(*args), sources)

    pushes = set()
    for item in activity:
        if item["type"] != "PushEvent":
            continue
        payload = item["payload"]
        ref = payload.get("ref", "")
        if not ref.startswith("refs/heads/"):
            continue
        name = ref.removeprefix("refs/heads/")
        sha = payload.get("head", "")
        pushes.add((name, sha))
        rows.append(event("Push", epoch(item["created_at"]), f"Push to {name}", item["actor"]["login"],
                          sha, f"{base}/commit/{sha}" if sha.strip("0") else base + "/activity"))

    for run in runs:
        name = run.get("name") or "Actions workflow"
        sha = run.get("head_sha") or ""
        ref = run.get("head_branch") or ""
        if run.get("path", "").split("@")[0] == ".github/workflows/project-trace.yml":
            # A run created by a push also records activity beyond the public event feed.
            if run["event"] == "push" and (ref, sha) not in pushes:
                rows.append(event("Push", epoch(run["created_at"]), f"Push to {ref}",
                                  "Recorded by the tracking workflow", sha, run["html_url"]))
            continue
        status = run.get("conclusion") or run["status"]
        when = run["updated_at"] if run["status"] == "completed" else run["created_at"]
        rows.append(event("Check", epoch(when), f"{name} · {status}", ref, sha, run["html_url"]))

    for pr in prs:
        if pr.get("merged_at"):
            rows.append(event("Merge", epoch(pr["merged_at"]), f"#{pr['number']} {pr['title']}",
                              f"{pr['head']['ref']} → {pr['base']['ref']}", pr.get("merge_commit_sha"), pr["html_url"]))

    for deploy in deployments:
        env = deploy.get("environment") or "Unspecified environment"
        sha = deploy.get("sha", "")
        default_link = f"{base}/deployments"
        rows.append(event("Deploy", epoch(deploy["created_at"]), f"{env} · requested", deploy.get("ref", ""),
                          sha, default_link))
        for status in api.pages(f"deployments/{deploy['id']}/statuses", 1):
            link = status.get("environment_url") or status.get("log_url") or default_link
            rows.append(event("Deploy", epoch(status["created_at"]), f"{env} · {status['state']}",
                              status.get("description") or deploy.get("ref", ""), sha, link))
    return sorted(rows, key=lambda r: -r["t"]), sorted(set(api.warnings))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repository", default=os.environ.get("GITHUB_REPOSITORY", "Mahadev2004/Ai_doubt_resolver"))
    parser.add_argument("--branch", default="main", help="Name of the checked-out branch")
    parser.add_argument("--out", type=Path, default=Path("project-trace"))
    args = parser.parse_args()
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repository):
        parser.error("Expected GitHub owner/repository")
    args.out.mkdir(parents=True, exist_ok=True)
    rows, warnings = collect(args.repository, args.branch)
    data = dict(repo=args.repository, branch=args.branch, kinds=KINDS, rows=rows, warnings=warnings,
                generated=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    # Escape script delimiters even when commit and PR titles contain HTML.
    encoded = json.dumps(data, ensure_ascii=True).replace("<", "\\u003c")
    template = HERE.joinpath("timeline.html").read_text(encoding="utf-8")
    (args.out / "adr-timeline.html").write_text(template.replace("__TRACE_DATA__", encoded), encoding="utf-8")
    captions = {}
    for row in reversed(rows):
        if row["kind"] in ("Merge", "Deploy"):
            title = " ".join(row["title"].replace("|", " ").split())
            captions.setdefault(row["t"], []).append(f"{row['kind']} / {title[:90]}")
    with (args.out / "captions.txt").open("w", encoding="utf-8") as stream:
        for timestamp, titles in sorted(captions.items()):
            stream.write(f"{timestamp}|{' · '.join(titles)}\n")
    print(" · ".join(f"{sum(r['kind'] == k for r in rows)} {k.lower()}" for k in KINDS))
    for warning in warnings:
        print(warning)


if __name__ == "__main__":
    main()
