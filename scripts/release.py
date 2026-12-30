"""Prepare the two public assets from this checkout and a trusted signed workflow."""

import argparse
import hashlib
import json
import plistlib
import re
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from ios.build import NAME, RELEASE, SHORTCUT, script_source, workflow


ROOT = Path(__file__).resolve().parents[1]
DESKTOP = "Twitter-X-Media-Downloader.user.js"
IOS = "X-Media-iOS-signed.zip"

# The two files were compared action-by-action after verifying the Apple
# signature. Never pair a changed workflow with the previous signature.
WORKFLOW_SHA256 = "34f3309778981cc6a65deb718022b212fd3c5d23dc4ad39c970e894bd12f49a9"
SIGNED_SHA256 = "8d2d41e1b4d1f075e11462e542bae4c2e617202497a48dd27b38ccf178adc91c"


def versions(script, tag):
    version = json.loads((ROOT / "package.json").read_bytes())["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or not re.fullmatch(r"v\d+(?:\.\d+)+", RELEASE):
        raise ValueError("Invalid userscript or iOS version")
    text = script.decode("utf-8-sig")
    if (re.findall(r"^//\s+@version\s+(\S+)", text, re.M) != [version] or
            f"static version = '{version}'" not in text):
        raise ValueError("Update @version, Config.version and package.json together")
    expected = f"v{version}-ios.{RELEASE[1:]}"
    if tag and tag != expected:
        raise ValueError(f"Expected release tag {expected}, got {tag}")
    return version, expected


def signed_workflow(unsigned, reference):
    if hashlib.sha256(unsigned).hexdigest() != WORKFLOW_SHA256 or plistlib.loads(unsigned) != workflow():
        raise ValueError("Workflow changed. Sign and verify a new shortcut before publishing.")
    with ZipFile(reference) as archive:
        filename = f"{SHORTCUT}.shortcut"
        if archive.namelist().count(filename) != 1:
            raise ValueError(f"Expected one signed {filename}")
        signed = archive.read(filename)
    if not signed.startswith(b"AEA1") or hashlib.sha256(signed).hexdigest() != SIGNED_SHA256:
        raise ValueError("Untrusted shortcut in the reference ZIP")
    return signed


def prepare(build, reference, out, tag):
    script = (ROOT / "script.js").read_bytes()
    version, expected = versions(script, tag)
    unsigned = (build / f"{SHORTCUT}.unsigned.shortcut").read_bytes()
    signed = signed_workflow(unsigned, reference)
    # Only the signed .shortcut is reused. Never copy old scripts or guides.
    files = {f"{SHORTCUT}.shortcut": signed}
    for name in (f"{NAME}.scriptable", f"{NAME}.js.txt", "安装说明.txt"):
        files[name] = (build / name).read_bytes()
    companion = json.loads(files[f"{NAME}.scriptable"])
    source = script_source()
    if (companion["name"] != NAME or companion["script"] != source or
            files[f"{NAME}.js.txt"] != source.encode("utf-8") or
            files["安装说明.txt"] != (ROOT / "ios" / "安装说明.txt").read_bytes()):
        raise ValueError("The companion script or installation guide is stale")
    out.mkdir(parents=True, exist_ok=True)
    with ZipFile(out / IOS, "w") as archive:
        for name, data in files.items():
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    (out / DESKTOP).write_bytes(script)
    (out / "title.txt").write_text(f"油猴脚本 {version} · X-Media iOS {RELEASE}", encoding="utf-8")
    (out / "notes.txt").write_text(
        f"- **{DESKTOP}** — Tampermonkey 油猴脚本 {version}，可在浏览器中下载媒体、裁剪视频和制作 GIF。\n"
        f"- **{IOS}** — iOS {RELEASE} 安装包，含已签名的 {SHORTCUT} 快捷指令、{NAME} 脚本及安装说明。"
        "请在 iPhone 中解压并按说明安装。\n", encoding="utf-8")
    print(f"Verified {expected}")
    for name in (DESKTOP, IOS):
        print(hashlib.sha256((out / name).read_bytes()).hexdigest(), name)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("build", type=Path, help="Output directory from ios/build.py")
    parser.add_argument("reference", type=Path, help="Previously verified signed iOS ZIP")
    parser.add_argument("output", type=Path)
    parser.add_argument("--tag", help="Require the pushed tag to match both versions")
    args = parser.parse_args()
    prepare(args.build, args.reference, args.output, args.tag)
