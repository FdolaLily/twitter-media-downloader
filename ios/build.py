"""Build the X-Media share sheet shortcut and its local Scriptable script."""

import argparse
import json
import plistlib
import subprocess
import sys
import uuid
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


HERE = Path(__file__).resolve().parent
# The installed v9 script and bookmark are shared across workflow fixes.
NAME = "X-Media-v9"
RELEASE = "v9.4"
SHORTCUT = "X-Media-v9.3"
SCRIPTABLE = "dk.simonbs.Scriptable"
RUN_SCRIPT = "UnifiedRunScriptIntent"
BOOKMARK = "CreateFileBookmarkIntent"

# Apple may expose a URL as raw text, a detected link or both. Keep all
# processing in Shortcuts and never let an ID pass through a numeric action.
INVISIBLE = r"[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]|\\(?=/)"
POST_ID = r"[1-9][0-9]{0,19}"
POST_PREFIX = r"(?:https?://)?(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com/(?:i/web|[a-z0-9_]{1,15})/status(?:es)?/"
POST_SUFFIX = r"(?:/(?:video|photo)/[1-4])?/?(?:[?#][^\s]*)?"
# Match through the ID only. Discard titles, tracking parameters and unrelated
# links before testing uniqueness. Don't accept a hostname embedded in a URL.
POST_LINK = (r"""(?i)(?:^|(?<=[\s(<\[【「《（“"'：，。]))""" + POST_PREFIX + POST_ID
             + r"""(?=$|[\s/?#)>\]】」》）”"'，。！？,!.])""")
POST_NUMBER = rf"(?i)(?:(?<=/status/)|(?<=/statuses/)){POST_ID}(?![0-9])"
SAME_ID = rf"^({POST_ID})(?:[\s,，、]+\1)*\s*$"
CONFIRMED = rf"(?i)^\s*(?:{POST_PREFIX})?({POST_ID}){POST_SUFFIX}\s*$"
FILENAME = r"xm9-[0-9a-f]{32}-[1-9][0-9]?\.(?:jpg|png|webp|gif|mp4)"
MANIFEST = rf"\A{FILENAME}(?:\n{FILENAME})*\z"
LABEL = r" · (?![^\r\n]*(?i:https?://))\S[^\r\n]*"
MENU = rf"\AMENU ([0-9a-f]{{32}})\n(1{LABEL}(?:\n2{LABEL}(?:\n3{LABEL})?)?)\z"


def converter_source():
    # Reuse the bundled encoder, including its MIT license, without fetching code.
    desktop = (HERE.parent / "script.js").read_text(encoding="utf-8-sig")
    start = desktop.index("/* Bundled gifenc 1.0.3")
    end = "const TmdGifenc = createGifenc();"
    gifenc = desktop[start:desktop.index(end, start) + len(end)]
    engine = "\n".join([gifenc, (HERE / "mp4.js").read_text(encoding="utf-8"),
                        (HERE / "gif-engine.js").read_text(encoding="utf-8")])
    template = (HERE / "convert.js").read_text(encoding="utf-8")
    marker = "/*__GIF_ENGINE__*/"
    if template.count(marker) != 1:
        raise ValueError("Expected exactly one GIF engine placeholder in convert.js")
    return template.replace(marker, json.dumps(engine, ensure_ascii=False))


def script_source():
    source = (HERE / "x-media.js").read_text(encoding="utf-8-sig")
    for marker, module in (("/*__RESOLVER__*/", (HERE / "resolve.js").read_text(encoding="utf-8-sig")),
                           ("/*__CONVERTER__*/", converter_source())):
        if source.count(marker) != 1:
            raise ValueError(f"Expected exactly one {marker} in x-media.js")
        source = source.replace(marker, module)
    return f"// {NAME} | {RELEASE}\n" + source


def identifier(label):
    # Keep action references stable across builds.
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"shortcuts:{NAME}/{label}")).upper()


def attachment(value):
    return {"WFSerializationType": "WFTextTokenAttachment", "Value": value}


def file_input(value):
    return attachment({**value, "Aggrandizements": [{
        "Type": "WFCoercionVariableAggrandizement", "CoercionItemClass": "WFGenericFileContentItem",
    }]})


def text(*parts):
    string, variables = "", {}
    for part in parts:
        if isinstance(part, str):
            string += part
        else:
            offset = len(string.encode("utf-16-le")) // 2
            variables[f"{{{offset}, 1}}"] = part
            string += "\ufffc"
    return {
        "WFSerializationType": "WFTextTokenString",
        "Value": {"string": string, "attachmentsByRange": variables},
    }


def workflow() -> dict:
    actions = []

    def action(kind, output=None, **params):
        if output:
            params["UUID"] = identifier(output)
            if kind not in ("conditional", "repeat.each", RUN_SCRIPT):
                params["CustomOutputName"] = output
        namespace = SCRIPTABLE + "." if kind in (RUN_SCRIPT, BOOKMARK) else "is.workflow.actions."
        actions.append({
            "WFWorkflowActionIdentifier": namespace + kind,
            "WFWorkflowActionParameters": params,
        })
        if output:
            name = "If Result" if kind == "conditional" else output
            return {"Type": "ActionOutput", "OutputUUID": params["UUID"], "OutputName": name}

    def if_present(value, group):
        action("conditional", GroupingIdentifier=group, WFControlFlowMode=0,
               WFInput={"Type": "Variable", "Variable": attachment(value)}, WFCondition=100)

    def match(value, pattern, label):
        return action("text.match", label, text=text(value),
                      WFMatchTextPattern=pattern, WFMatchTextCaseSensitive=True)

    def capture(matches, index, label):
        return action("text.match.getgroup", label, matches=attachment(matches),
                      WFGetGroupType="Group At Index", WFGroupIndex=str(index))

    def alert_and_exit(message):
        action("alert", WFAlertActionTitle=SHORTCUT, WFAlertActionCancelButtonShown=False,
               WFAlertActionMessage=message)
        action("exit")

    # The import question supplies a device-local folder reference. A bare path
    # from another app cannot carry its permission into Shortcuts.
    folder_index = len(actions)
    folder = action("documentpicker.open", "本机媒体目录", WFGetFilePath="/",
                    WFShowFilePicker=False, WFFileErrorIfNotFound=True, WFGetFolderContents=False)
    shared = {"Type": "ExtensionInput"}
    setup = identifier("share or setup")
    if_present(shared, setup)
    raw = action("gettext", "分享原文", WFTextActionText=text(shared))
    links = action("detect.link", "分享链接", WFInput=attachment(shared))
    cleaned = action("text.replace", "分享内容", WFInput=text(raw, "\n", links),
                     WFReplaceTextRegularExpression=True, WFReplaceTextFind=INVISIBLE,
                     WFReplaceTextReplace="")
    posts = match(cleaned, POST_LINK, "帖子链接")
    ids = match(posts, POST_NUMBER, "候选编号")
    unique = match(ids, SAME_ID, "同一帖子")
    automatic = identifier("one distinct post")
    if_present(unique, automatic)
    match(unique, "^" + POST_ID, "自动识别的编号")
    action("conditional", GroupingIdentifier=automatic, WFControlFlowMode=1)
    action("ask", "手动输入", WFInputType="Text",
           WFAskActionPrompt="无法确定唯一的帖子。请粘贴一条 X 帖子链接，或输入帖子编号。")
    selected = action("conditional", "选定的帖子", GroupingIdentifier=automatic, WFControlFlowMode=2)
    checked = match(selected, CONFIRMED, "已确认的帖子")
    valid = identifier("valid link")
    if_present(checked, valid)
    group = capture(checked, 1, "匹配的编号")
    post_id = action("gettext", "帖子编号", WFTextActionText=text(group))
    request = {"Type": "Variable", "VariableName": "媒体请求"}
    action("setvariable", WFVariableName=request["VariableName"], WFInput=attachment(post_id))
    action("conditional", GroupingIdentifier=valid, WFControlFlowMode=1)
    alert_and_exit("没有识别到帖子。请在 X 中复制帖子链接后重试，或只填入 /status/ 后的数字。")
    action("conditional", GroupingIdentifier=valid, WFControlFlowMode=2)
    action("conditional", GroupingIdentifier=setup, WFControlFlowMode=1)
    action(BOOKMARK, name=NAME, location=attachment(folder), ShowWhenRun=False)
    alert_and_exit("本机文件夹书签已创建。请在 X 中分享一条公开帖给此快捷指令。")
    action("conditional", GroupingIdentifier=setup, WFControlFlowMode=2)

    # One format choice, up to 99 file choices and the final manifest.
    rounds = identifier("request loop")
    action("repeat.count", GroupingIdentifier=rounds, WFControlFlowMode=0, WFRepeatCount=102)
    result = action(RUN_SCRIPT, "Script Result",
                    AppIntentDescriptor={
                        "TeamIdentifier": "8NQFWJHC63", "BundleIdentifier": SCRIPTABLE,
                        "AppIntentIdentifier": RUN_SCRIPT, "Name": "Scriptable",
                    },
                    savedScript={"title": {"key": NAME}, "identifier": NAME,
                                 "symbol": {"systemName": "curlybraces"}},
                    inputType="text", text=attachment(request),
                    OpenWhenRun=False, allowLongRunning=True, ShowWhenRun=False)

    # Test text matches, not literal equality on an untyped App Intent result.
    for status, pattern in (("已取消", r"\ACANCEL\z"), ("处理失败", r"\AERROR ")):
        guard = identifier(status)
        if_present(match(result, pattern, status), guard)
        if status == "处理失败":
            alert_and_exit(text(result))
        else:
            action("exit")
        action("conditional", GroupingIdentifier=guard, WFControlFlowMode=2)

    # Keep the opaque token out of the native picker and its labels out of the reply.
    menu, choice = identifier("has menu"), identifier("made choice")
    options = match(result, MENU, "待选菜单")
    if_present(options, menu)
    ticket = capture(options, 1, "请求标识")
    labels = capture(options, 2, "选项文字")
    items = action("text.split", "选项列表", text=text(labels), WFTextSeparator="New Lines")
    picked = action("choosefromlist", "所选项目", WFInput=attachment(items),
                    WFChooseFromListActionPrompt="选择保存格式或大小",
                    WFChooseFromListActionSelectMultiple=False, WFChooseFromListActionSelectAll=False)
    number = match(picked, r"\A[123](?= · \S)", "所选序号")
    if_present(number, choice)
    reply = action("gettext", "选择结果", WFTextActionText=text(ticket, ":", number))
    action("setvariable", WFVariableName=request["VariableName"], WFInput=attachment(reply))
    action("conditional", GroupingIdentifier=choice, WFControlFlowMode=1)
    action("exit")
    action("conditional", GroupingIdentifier=choice, WFControlFlowMode=2)
    action("conditional", GroupingIdentifier=menu, WFControlFlowMode=1)

    # Validate the entire manifest before any lookup. Reject paths, unexpected
    # suffixes and malformed rows instead of saving a partial gallery.
    safe = identifier("valid manifest")
    if_present(match(result, MANIFEST, "本机文件清单"), safe)
    lines = action("text.split", "媒体列表", text=text(result), WFTextSeparator="New Lines")
    loop = identifier("loop")
    action("repeat.each", GroupingIdentifier=loop, WFControlFlowMode=0, WFInput=attachment(lines))
    action("documentpicker.open", "媒体文件", WFFile=attachment(folder), WFShowFilePicker=False,
           WFGetFilePath=text({"Type": "Variable", "VariableName": "Repeat Item 2"}),
           WFFileErrorIfNotFound=True, WFGetFolderContents=False)
    files = action("repeat.each", "Repeat Results", GroupingIdentifier=loop, WFControlFlowMode=2)
    action("savetocameraroll", WFInput=file_input(files))
    action("exit")
    action("conditional", GroupingIdentifier=safe, WFControlFlowMode=1)
    alert_and_exit("没有收到有效的本机媒体文件名，请检查 Scriptable 中的 X-Media-v9 脚本。")
    action("conditional", GroupingIdentifier=safe, WFControlFlowMode=2)
    action("conditional", GroupingIdentifier=menu, WFControlFlowMode=2)
    action("nothing")
    action("repeat.count", GroupingIdentifier=rounds, WFControlFlowMode=2)
    alert_and_exit("选择次数超出上限。请重新分享帖子。")

    return {
        "WFWorkflowActions": actions,
        "WFWorkflowTypes": ["ActionExtension"],
        "WFWorkflowInputContentItemClasses": ["WFURLContentItem", "WFStringContentItem"],
        "WFWorkflowHasShortcutInputVariables": True,
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowImportQuestions": [{
            "ActionIndex": folder_index, "Category": "Parameter", "ParameterKey": "WFFile",
            "DefaultValue": {}, "Text": "请选择「我的 iPhone」中的 X-Media-v9 文件夹。已安装 v9 可沿用原目录。",
        }],
        "WFWorkflowClientVersion": "2106.0.3",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59693, "WFWorkflowIconStartColor": 463140863},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Destination directory")
    parser.add_argument("--sign", action="store_true",
                        help="On macOS, send the shortcut to Apple for signing before packaging")
    args = parser.parse_args()
    if args.sign and sys.platform != "darwin":
        parser.error("--sign requires macOS and Apple Shortcuts")

    source = script_source()
    instructions = HERE / "安装说明.txt"
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    shortcut = out / f"{SHORTCUT}.unsigned.shortcut"
    shortcut.write_bytes(plistlib.dumps(workflow(), fmt=plistlib.FMT_BINARY))
    if args.sign:
        signed = out / f"{SHORTCUT}.shortcut"
        subprocess.run(["/usr/bin/shortcuts", "sign", "--mode", "anyone",
                        "--input", str(shortcut), "--output", str(signed)], check=True)
        shortcut = signed

    guide = out / instructions.name
    if guide != instructions:
        guide.write_bytes(instructions.read_bytes())
    scriptable = out / f"{NAME}.scriptable"
    scriptable.write_text(json.dumps({
        "name": NAME,
        "icon": {"color": "blue", "glyph": "download"},
        "always_run_in_app": False,
        "share_sheet_inputs": [],
        "script": source,
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    plain = out / f"{NAME}.js.txt"
    plain.write_bytes(source.encode("utf-8"))
    package = out / f"X-Media-iOS-{RELEASE}.zip"
    with ZipFile(package, "w") as archive:
        for path in (shortcut, guide, scriptable, plain):
            archive.writestr(ZipInfo(path.name), path.read_bytes(), compress_type=ZIP_DEFLATED)
    print(package)


if __name__ == "__main__":
    main()
