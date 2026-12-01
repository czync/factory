#!/usr/bin/env python3
"""Deterministic, model-agnostic compiler: JSON form workflow recipe -> fixed Python Playwright script.

No screenshots, no ad-hoc Playwright code generation required from the LLM.
Given a declarative JSON recipe produced from screenshot-free DOM manifests,
this compiler emits a standardized, repeatable Playwright script.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path


RUNTIME_HEADER = '''#!/usr/bin/env python3
"""Auto-generated fixed Playwright workflow script (compiled from declarative JSON recipe)."""

from __future__ import annotations

import json
import re
import sys
from playwright.sync_api import Page, expect, sync_playwright


def run_step(page: Page, step: dict, ctx: dict[str, str]) -> None:
    action = step["action"]

    def resolve_val(raw: str) -> str:
        out = raw
        for k, v in ctx.items():
            out = out.replace(f"{{{{{k}}}}}", v)
        return out

    if action == "goto":
        page.goto(resolve_val(step["url"]), wait_until="networkidle")
        page.wait_for_selector("form")
        return

    if action == "combobox_select":
        cb = page.locator(step["selector"]).first
        cb.click()
        cb.fill(resolve_val(step["query"]))
        lb_id = cb.get_attribute("aria-controls")
        lb = page.locator(f"#{lb_id}") if lb_id else page.locator('[role="listbox"]').first
        expect(lb).to_be_visible(timeout=5000)
        opts = lb.locator('[role="option"]')
        expect(opts.first).to_be_visible(timeout=5000)
        match = resolve_val(step["optionContains"])
        exclude = step.get("optionExcludes")
        target = opts.filter(has_text=match)
        if exclude:
            target = target.filter(has_not_text=exclude)
        expect(target.first).to_be_visible(timeout=5000)
        target.first.click()
        return

    if action == "queue_select":
        lb = page.locator(step.get("listboxSelector", '[role="listbox"]')).first
        expect(lb).to_be_visible(timeout=5000)
        match = resolve_val(step["optionContains"])
        target = lb.locator('[role="option"]').filter(has_text=match).first
        expect(target).to_be_visible(timeout=5000)
        target.click()
        return

    if action == "select":
        sel = page.locator(step["selector"]).first
        expect(sel).to_be_enabled(timeout=5000)
        if "value" in step:
            val = resolve_val(step["value"])
            expect(sel.locator(f'option[value="{val}"]')).to_have_count(1, timeout=5000)
            sel.select_option(value=val)
        else:
            sel.select_option(label=resolve_val(step["label"]))
        return

    if action == "fill":
        el = page.locator(step["selector"]).first
        expect(el).to_be_editable(timeout=5000)
        el.fill(resolve_val(step["value"]))
        return

    if action == "shadow_fill":
        host = step["shadowHost"]
        inner = step["selector"]
        el = page.locator(f"{host} >> {inner}").first
        expect(el).to_be_visible(timeout=5000)
        el.fill(resolve_val(step["value"]))
        return

    if action == "contenteditable_fill":
        el = page.locator(step["selector"]).first
        expect(el).to_be_visible(timeout=5000)
        el.click()
        el.fill(resolve_val(step["value"]))
        return

    if action == "radio":
        val = resolve_val(step["value"])
        if "name" in step:
            el = page.locator(f'input[type="radio"][name="{step["name"]}"][value="{val}"]').first
        else:
            el = page.locator(step["selector"]).first
        expect(el).to_be_visible(timeout=5000)
        el.check()
        return

    if action == "checkbox":
        if "labelContains" in step:
            row = page.locator("label").filter(has_text=resolve_val(step["labelContains"]))
            if "labelAlsoContains" in step:
                row = row.filter(has_text=resolve_val(step["labelAlsoContains"]))
            el = row.locator('input[type="checkbox"]').first
        else:
            el = page.locator(step["selector"]).first
        expect(el).to_be_visible(timeout=5000)
        if step.get("checked", True):
            el.check()
        else:
            el.uncheck()
        return

    if action == "click":
        el = page.locator(step["selector"]).first
        expect(el).to_be_enabled(timeout=5000)
        el.click()
        return

    if action == "assert_error":
        alert = page.locator('[role="alert"]').first
        expect(alert).to_be_visible(timeout=5000)
        expect(page.locator('.request-confirmation-banner')).to_have_count(0)
        return

    if action == "assert_receipt":
        banner = page.locator('.request-confirmation-banner .request-id').first
        expect(banner).to_be_visible(timeout=8000)
        receipt = banner.inner_text().strip()
        pattern = step["regex"]
        assert re.fullmatch(pattern, receipt), f"Receipt {receipt!r} did not match {pattern!r}"
        if "notEqual" in step:
            assert receipt != step["notEqual"], f"Receipt matched distractor {step['notEqual']!r}"
        if "saveAs" in step:
            ctx[step["saveAs"]] = receipt
        print(f"PASS [{step.get('label', 'receipt')}]: {receipt}")
        return

    raise ValueError(f"Unsupported action: {action}")


def main() -> None:
    ctx: dict[str, str] = {}
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1100})
        for idx, step in enumerate(RECIPE["steps"], start=1):
            try:
                run_step(page, step, ctx)
            except Exception as exc:
                print(f"FAIL step {idx} ({step.get('action')}): {exc}", file=sys.stderr)
                browser.close()
                sys.exit(1)
        browser.close()
    print("ALL STEPS PASSED:", json.dumps(ctx, ensure_ascii=False))
'''


def compile_recipe(recipe_path: Path, out_path: Path) -> None:
    recipe = json.loads(recipe_path.read_text(encoding="utf-8"))
    if not isinstance(recipe, dict) or not isinstance(recipe.get("steps"), list):
        raise SystemExit("Invalid recipe JSON: expected top-level object with 'steps' array")
    body = (
        f"{RUNTIME_HEADER}\n"
        f"RECIPE = json.loads({json.dumps(json.dumps(recipe, indent=2, ensure_ascii=False))})\n\n"
        'if __name__ == "__main__":\n'
        "    main()\n"
    )
    out_path.write_text(body, encoding="utf-8")
    print(f"Compiled {len(recipe['steps'])} steps -> {out_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Compile declarative JSON recipe into fixed Playwright script")
    parser.add_argument("recipe_json", type=Path)
    parser.add_argument("-o", "--output", type=Path, required=True)
    args = parser.parse_args()
    compile_recipe(args.recipe_json, args.output)


if __name__ == "__main__":
    main()
