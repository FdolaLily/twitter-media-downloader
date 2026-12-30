"""Exercise the serialized share-sheet workflow without a phone or a network."""
import json
import plistlib
import re
import unittest
from pathlib import Path

from ios.build import script_source, workflow


IOS = Path(__file__).resolve().parents[1] / "ios"
NAME = "X-Media-v9"
NATIVE = "is.workflow.actions."
APP = "dk.simonbs.Scriptable."


def token(value):
    return value["Value"]["attachmentsByRange"]["{0, 1}"]


def pattern(params):
    # ICU's absolute end-of-input anchor is spelled \Z before Python 3.14.
    return re.compile(params["WFMatchTextPattern"].replace(r"\z", r"\Z"))


class WorkflowTest(unittest.TestCase):
    def setUp(self):
        self.shortcut = plistlib.loads(plistlib.dumps(workflow(), fmt=plistlib.FMT_BINARY))
        actions = self.shortcut["WFWorkflowActions"]
        self.kinds = [a["WFWorkflowActionIdentifier"] for a in actions]
        self.params = [a["WFWorkflowActionParameters"] for a in actions]

    def indices(self, kind):
        return [i for i, k in enumerate(self.kinds) if k == NATIVE + kind]

    def group(self, index):
        group_id = self.params[index]["GroupingIdentifier"]
        return [i for i, p in enumerate(self.params) if p.get("GroupingIdentifier") == group_id]

    def test_folder_is_selected_once_and_bookmarked_only_without_share_input(self):
        root, file = self.indices("documentpicker.open")
        question, = self.shortcut["WFWorkflowImportQuestions"]
        self.assertEqual(question["ActionIndex"], root)
        self.assertEqual(question["Category"], "Parameter")
        self.assertEqual(question["ParameterKey"], "WFFile")
        self.assertNotIn("WFFile", self.params[root])
        self.assertEqual(self.params[root]["WFGetFilePath"], "/")
        self.assertFalse(self.params[root]["WFGetFolderContents"])
        guard, other, end = self.group(self.indices("conditional")[0])
        self.assertEqual(self.params[guard]["WFInput"]["Variable"]["Value"], {"Type": "ExtensionInput"})
        setup = self.kinds.index(APP + "CreateFileBookmarkIntent")
        run = self.kinds.index(APP + "UnifiedRunScriptIntent")
        self.assertTrue(root < guard < run < other < setup < end)
        self.assertEqual(self.params[setup]["name"], NAME)
        self.assertEqual(self.params[setup]["location"]["Value"]["OutputUUID"], self.params[root]["UUID"])
        self.assertEqual(self.params[file]["WFFile"], self.params[setup]["location"])
        self.assertEqual(self.kinds[setup + 1:end], [NATIVE + "alert", NATIVE + "exit"])

    def test_share_text_and_detected_links_are_both_used(self):
        raw = self.indices("gettext")[0]
        links, = self.indices("detect.link")
        joined, = self.indices("text.replace")
        self.assertEqual(token(self.params[raw]["WFTextActionText"]), {"Type": "ExtensionInput"})
        self.assertEqual(self.params[links]["WFInput"]["Value"], {"Type": "ExtensionInput"})
        pair = self.params[joined]["WFInput"]["Value"]
        self.assertEqual(pair["string"], "\ufffc\n\ufffc")
        for offset, source in ((0, raw), (2, links)):
            ref = pair["attachmentsByRange"][f"{{{offset}, 1}}"]
            self.assertEqual(ref["OutputUUID"], self.params[source]["UUID"])
        self.assertTrue(self.params[joined]["WFReplaceTextRegularExpression"])
        urls, numbers, same, first, checked = self.indices("text.match")[:-3]
        for i, source in ((urls, joined), (numbers, urls), (same, numbers), (first, same)):
            self.assertEqual(token(self.params[i]["text"])["OutputUUID"], self.params[source]["UUID"])
        _, other, end = self.group(same + 1)
        ask, = self.indices("ask")
        self.assertTrue(same < first < other < ask < end < checked)
        self.assertEqual(self.params[ask]["WFInputType"], "Text")
        self.assertEqual(token(self.params[checked]["text"])["OutputUUID"], self.params[end]["UUID"])
        self.assertNotIn(NATIVE + "getclipboard", self.kinds)
        _, other, end = self.group(checked + 1)
        self.assertIn(NATIVE + "exit", self.kinds[other:end])

    def identify(self, raw, detected="", manual=None):
        # Execute the exported patterns in order. A list of text matches is
        # represented by newline-separated text in a Shortcuts text token.
        clean = self.params[self.indices("text.replace")[0]]
        text = re.sub(clean["WFReplaceTextFind"], clean["WFReplaceTextReplace"], raw + "\n" + detected)
        urls, numbers, same, first, checked = (pattern(self.params[i]) for i in self.indices("text.match")[:-3])
        found = "\n".join(urls.findall(text))
        ids = "\n".join(numbers.findall(found))
        selected = first.search(ids).group() if same.search(ids) else manual
        result = checked.search(selected or "")
        return result and result.group(1)

    def test_share_recognizes_titles_tracking_links_and_duplicate_posts(self):
        post_id = "1900000000000000001"
        url = f"https://x.com/example/status/{post_id}?example=-Example&lang=en"
        duplicate = f"https://mobile.twitter.com/i/web/status/{post_id}/video/1"
        for raw, links in ((url, ""), ("标题", url), (url, url), (url, duplicate),
                           ("标题\n \u200e" + url + "\u200f\n", ""), (url, "https://example.com"),
                           (f"{url}\r\n{duplicate}", ""), (url.replace("/", r"\/"), ""),
                           ("https://example.com\u2028" + url, ""), ("【" + duplicate + "】", ""),
                           (url.replace("status", "sta\u200btus"), ""),
                           (f"链接：X.COM/i/STATUS/{post_id}/photo/2", ""),
                           (f"（https://twitter.com/123/statuses/{post_id}）", "")):
            self.assertEqual(self.identify(raw, links), post_id, (raw, links))

    def test_unknown_or_ambiguous_share_requires_deliberate_text_input(self):
        post_id = "1900000000000000001"
        url = f"https://x.com/example/status/{post_id}"
        other = url[:-1] + "2"
        for value in ("", post_id, "https://x.com/a/status/0", "https://x.com/a/status/" + "1" * 21,
                      "https://example.org/?link=" + url, url.replace("x.com", "x.com.example.org"),
                      url.replace("x.com", "x.com@evil.org"), url + "abc", url + "\n" + other):
            self.assertIsNone(self.identify(value), value)
        self.assertIsNone(self.identify(url, other))
        self.assertEqual(self.identify(url, other, manual=other), post_id[:-1] + "2")
        self.assertEqual(self.identify("标题", manual=" " + url + "/video/1?s=46\n"), post_id)
        self.assertEqual(self.identify("标题", manual=post_id), post_id)
        for invalid in ("", "https://example.org", url + "\n" + other, "0", "1" * 21):
            self.assertIsNone(self.identify("标题", manual=invalid))

    def test_the_only_run_action_receives_only_decimal_text(self):
        run, = [i for i, k in enumerate(self.kinds) if k == APP + "UnifiedRunScriptIntent"]
        args = self.params[run]
        self.assertEqual(args["savedScript"]["identifier"], NAME)
        self.assertEqual(args["savedScript"]["title"]["key"], NAME)
        self.assertEqual(args["inputType"], "text")
        self.assertFalse(args["OpenWhenRun"])
        self.assertTrue(args["allowLongRunning"])
        self.assertNotIn("javaScript", args)
        self.assertNotIn("parameter", args)
        self.assertNotIn(NATIVE + "base64encode", self.kinds)
        self.assertNotIn(NATIVE + "downloadurl", self.kinds)
        group, = self.indices("text.match.getgroup")
        self.assertEqual(self.params[group]["WFGroupIndex"], "1")
        self.assertEqual(self.params[group]["matches"]["Value"]["OutputUUID"],
                         self.params[self.indices("text.match")[-4]]["UUID"])
        self.assertEqual(self.kinds[run - 1], NATIVE + "gettext")
        digits = self.params[run - 1]["WFTextActionText"]
        self.assertEqual(digits["Value"]["string"], "\ufffc")
        self.assertEqual(token(digits)["OutputUUID"], self.params[group]["UUID"])
        self.assertEqual(args["text"]["Value"]["OutputUUID"], self.params[run - 1]["UUID"])

    def test_status_checks_and_manifest_guard_fail_closed(self):
        cancel, error, valid = self.indices("text.match")[-3:]
        root, file = self.indices("documentpicker.open")
        result = self.params[self.group(self.indices("conditional")[0])[-1]]["UUID"]
        for i in (cancel, error, valid):
            self.assertEqual(token(self.params[i]["text"])["OutputUUID"], result)
        for index, value in ((cancel, "CANCEL"), (error, "ERROR 下载失败")):
            self.assertRegex(value, pattern(self.params[index]))
            start, end = self.group(index + 1)
            self.assertTrue(root < start < end < valid)
            self.assertEqual(self.kinds[end - 1], NATIVE + "exit")
        self.assertNotIn(NATIVE + "alert", self.kinds[cancel:error])
        alert = self.kinds.index(NATIVE + "alert", error, valid)
        self.assertEqual(token(self.params[alert]["WFAlertActionMessage"])["OutputUUID"], result)
        _, bad, end = self.group(valid + 1)
        self.assertTrue(valid < file < bad)
        self.assertIn(NATIVE + "exit", self.kinds[bad:end])

        names = pattern(self.params[valid])
        key = "xm9-" + "1a" * 16
        image = key + "-1.jpg"
        self.assertRegex(image, names)
        self.assertRegex(image + "\n" + key + "-2.mp4\n" + key + "-3.gif", names)
        for invalid in ("", "CANCEL", "ERROR filename", image + "\n", image + "\nother.png",
                        "../" + image, image + "/../secret", image.upper(), key + "-0.gif",
                        key + "-1.html", key + "-1.gif?x=2", key + "-1.mp4\n\n" + image):
            self.assertNotRegex(invalid, names)

    def test_only_fetched_files_reach_the_single_save(self):
        split, = self.indices("text.split")
        loop, done = self.indices("repeat.each")
        _, read = self.indices("documentpicker.open")
        save, = self.indices("savetocameraroll")
        self.assertEqual(self.group(loop), [loop, done])
        self.assertEqual(self.params[split]["WFTextSeparator"], "New Lines")
        self.assertEqual(token(self.params[split]["text"])["OutputName"], "If Result")
        self.assertEqual(self.params[loop]["WFInput"]["Value"]["OutputUUID"], self.params[split]["UUID"])
        self.assertTrue(loop < read == done - 1 < done < save)
        self.assertTrue(self.params[read]["WFFileErrorIfNotFound"])
        self.assertFalse(self.params[read]["WFGetFolderContents"])
        self.assertEqual(token(self.params[read]["WFGetFilePath"]), {"Type": "Variable", "VariableName": "Repeat Item"})
        files = self.params[save]["WFInput"]["Value"]
        self.assertEqual(files["OutputUUID"], self.params[done]["UUID"])
        self.assertEqual(files["Aggrandizements"][0]["CoercionItemClass"], "WFGenericFileContentItem")
        self.assertNotIn(NATIVE + "file.delete", self.kinds)

    def test_no_untyped_comparisons_or_forward_references(self):
        seen = set()

        def check(value):
            if isinstance(value, dict):
                if value.get("Type") == "ActionOutput":
                    self.assertIn(value["OutputUUID"], seen)
                for child in value.values():
                    check(child)
            elif isinstance(value, list):
                for child in value:
                    check(child)

        for i, params in enumerate(self.params):
            check(params)
            self.assertNotIn("WFConditionalActionString", params)
            if "WFCondition" in params:
                self.assertEqual(params["WFCondition"], 100)
                ref = params["WFInput"]["Variable"]["Value"]
                if ref["Type"] != "ExtensionInput":
                    self.assertEqual(self.kinds[i - 1], NATIVE + "text.match")
                    self.assertEqual(ref["OutputUUID"], self.params[i - 1]["UUID"])
            if "UUID" in params:
                self.assertNotIn(params["UUID"], seen)
                seen.add(params["UUID"])

    def test_script_embeds_converter_and_resolver_once(self):
        source = script_source()
        for marker in ("/*__GIF_ENGINE__*/", "/*__RESOLVER__*/", "/*__CONVERTER__*/"):
            self.assertNotIn(marker, source)
        self.assertEqual(source.count((IOS / "resolve.js").read_text(encoding="utf-8-sig")), 1)
        self.assertEqual(source.count("/* Bundled gifenc 1.0.3"), 1)
        for name in ("mp4.js", "gif-engine.js"):
            encoded = json.dumps((IOS / name).read_text(encoding="utf-8"), ensure_ascii=False)
            self.assertEqual(source.count(encoded[1:-1]), 1)
