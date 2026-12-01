#!/usr/bin/env python3
"""Screenshot-free DOM + Open Shadow DOM form inspector for model-agnostic script generation.

Outputs a compact JSON manifest describing all form controls, ARIA comboboxes,
cascading selects, Shadow DOM inputs, contenteditable regions, and buttons—
with zero screenshots and zero access to application source code.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

INSPECT_JS = """() => {
  const controls = [];

  function labelFor(el, root) {
    if (el.getAttribute('aria-label')) return el.getAttribute('aria-label').trim();
    if (el.id) {
      const lbl = root.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (lbl) return lbl.textContent.trim();
    }
    const parentLabel = el.closest('label');
    if (parentLabel) return parentLabel.textContent.trim();
    return '';
  }

  function walk(root, shadowHost) {
    const selector = 'input, select, textarea, button, [role="combobox"], [contenteditable="true"], [role="listbox"]';
    for (const el of root.querySelectorAll(selector)) {
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' && el.type === 'hidden') continue;
      const item = {
        tag,
        type: el.type || null,
        role: el.getAttribute('role') || null,
        name: el.getAttribute('name') || null,
        id: el.id || null,
        label: labelFor(el, root),
        ariaControls: el.getAttribute('aria-controls') || null,
        placeholder: el.getAttribute('placeholder') || null,
        disabled: Boolean(el.disabled),
        readOnly: Boolean(el.readOnly),
        contentEditable: el.getAttribute('contenteditable') === 'true',
        shadowHost: shadowHost || null,
      };
      if (tag === 'select') {
        item.options = Array.from(el.options).map((o) => ({
          value: o.value,
          text: o.textContent.trim(),
        }));
      }
      if (tag === 'input' && (el.type === 'radio' || el.type === 'checkbox')) {
        item.value = el.value;
        item.checked = Boolean(el.checked);
      }
      if (tag === 'button') {
        item.text = el.textContent.trim();
      }
      controls.push(item);
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        walk(el.shadowRoot, el.tagName.toLowerCase());
      }
    }
  }

  walk(document, null);
  const headings = Array.from(document.querySelectorAll('h1, h2, h3')).map((h) => h.textContent.trim());
  const listboxes = Array.from(document.querySelectorAll('[role="listbox"]')).map((lb) => ({
    id: lb.id || null,
    ariaLabel: lb.getAttribute('aria-label') || null,
    inForm: Boolean(lb.closest('form')),
    optionCount: lb.querySelectorAll('[role="option"]').length,
    sampleOptions: Array.from(lb.querySelectorAll('[role="option"]'))
      .slice(0, 5)
      .map((o) => o.innerText.trim().split('\\n')),
  }));
  return {
    url: location.href,
    title: document.title,
    headings,
    controls,
    listboxes,
  };
}"""


def inspect_urls(urls: list[tuple[str, str]], out_dir: Path, probe_comboboxes: bool) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page(viewport={"width": 1440, "height": 1000})
        for name, url in urls:
            page.goto(url, wait_until="networkidle")
            page.wait_for_selector("form")
            page.wait_for_timeout(300)
            manifest = page.evaluate(INSPECT_JS)

            if probe_comboboxes:
                probed = []
                combos = page.locator('[role="combobox"]')
                for idx in range(combos.count()):
                    cb = combos.nth(idx)
                    cb_name = cb.get_attribute("name") or cb.get_attribute("id") or f"combobox-{idx}"
                    cb.focus()
                    page.wait_for_timeout(350)
                    lb_id = cb.get_attribute("aria-controls")
                    options_sample: list[list[str]] = []
                    in_form = True
                    if lb_id:
                        lb = page.locator(f"#{lb_id}")
                        if lb.count() > 0:
                            in_form = lb.evaluate("el => Boolean(el.closest('form'))")
                            options_sample = lb.evaluate(
                                "el => Array.from(el.querySelectorAll('[role=\"option\"]')).slice(0, 6).map(o => o.innerText.trim().split('\\n'))"
                            )
                    probed.append(
                        {
                            "combobox": cb_name,
                            "ariaControls": lb_id,
                            "listboxInForm": in_form,
                            "sampleOptionLines": options_sample,
                        }
                    )
                manifest["probedComboboxes"] = probed

            target = out_dir / f"{name}.manifest.json"
            target.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
            print(f"Inspected {name}: {len(manifest['controls'])} controls -> {target}")
        browser.close()


def main() -> None:
    parser = argparse.ArgumentParser(description="Screenshot-free DOM form inspector")
    parser.add_argument("--base-url", default="http://localhost:5173")
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--probe-comboboxes", action="store_true")
    args = parser.parse_args()

    base = args.base_url.rstrip("/")
    urls = [
        ("servicenow", f"{base}/mock-portals/servicenow"),
        ("servicenow-approve", f"{base}/mock-portals/servicenow-approve"),
        ("sailpoint", f"{base}/mock-portals/sailpoint"),
        ("sailpoint-approve", f"{base}/mock-portals/sailpoint-approve"),
        ("jira-intake", f"{base}/mock-portals/jira-intake"),
    ]
    inspect_urls(urls, Path(args.out_dir), args.probe_comboboxes)


if __name__ == "__main__":
    main()
