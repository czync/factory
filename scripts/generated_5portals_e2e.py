#!/usr/bin/env python3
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

RECIPE = json.loads("{\n  \"version\": \"1.0\",\n  \"steps\": [\n    {\n      \"action\": \"goto\",\n      \"url\": \"http://localhost:5173/mock-portals/servicenow\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-cmdb-ci\",\n      \"value\": \"Custody Settlement Engine\"\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_error\"\n    },\n    {\n      \"action\": \"combobox_select\",\n      \"selector\": \"#sn-cmdb-ci\",\n      \"query\": \"APP-012\",\n      \"optionContains\": \"APP-012\",\n      \"optionExcludes\": \"APP-012-DR\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#sn-environment\",\n      \"value\": \"env-prod-use1\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-short-desc\",\n      \"value\": \"[Wave W0] APP-012 Custody Settlement Engine AWS production onboarding\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-namespace\",\n      \"value\": \"cus-app012-prod\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#sn-change-type\",\n      \"value\": \"normal\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"input[name='cab_meeting_date']\",\n      \"value\": \"2026-12-03\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"input[name='rollback_minutes']\",\n      \"value\": \"45\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-stakeholder-email\",\n      \"value\": \"elena.vance@corp.internal\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-window-start\",\n      \"value\": \"2026-12-05T22:00\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-window-end\",\n      \"value\": \"2026-12-05T23:30\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#sn-timezone\",\n      \"value\": \"America/New_York\"\n    },\n    {\n      \"action\": \"radio\",\n      \"name\": \"risk_level\",\n      \"value\": \"moderate\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='requires_firewall']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"input[name='firewall_ports']\",\n      \"value\": \"TCP 443, 5000\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-impl-plan\",\n      \"value\": \"Deploy APP-012 to the production EKS namespace and verify readiness and settlement smoke tests. If validation fails, restore the previous release and confirm recovery within 45 minutes.\"\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_receipt\",\n      \"label\": \"ServiceNow Request\",\n      \"regex\": \"^RITM0\\\\d{6}$\",\n      \"notEqual\": \"RITM0840001\",\n      \"saveAs\": \"sn_ritm\"\n    },\n    {\n      \"action\": \"goto\",\n      \"url\": \"http://localhost:5173/mock-portals/servicenow-approve\"\n    },\n    {\n      \"action\": \"queue_select\",\n      \"listboxSelector\": \"[role='listbox'][aria-label='ServiceNow approval queue']\",\n      \"optionContains\": \"{{sn_ritm}}\"\n    },\n    {\n      \"action\": \"radio\",\n      \"name\": \"sn_decision\",\n      \"value\": \"approve\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-approver-id\",\n      \"value\": \"EV-8821\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='cab_checklist'][value='risk_reviewed']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='cab_checklist'][value='rollback_ready']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sn-appr-comment\",\n      \"value\": \"Reviewed the APP-012 change risk and verified the rollback runbook for the maintenance window.\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='mfa_ack']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_receipt\",\n      \"label\": \"ServiceNow Approve\",\n      \"regex\": \"^APPR-SN-\\\\d{6}$\"\n    },\n    {\n      \"action\": \"goto\",\n      \"url\": \"http://localhost:5173/mock-portals/sailpoint\"\n    },\n    {\n      \"action\": \"combobox_select\",\n      \"selector\": \"#sp-app-input\",\n      \"query\": \"APP-012\",\n      \"optionContains\": \"APP-012\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#sp-env-select\",\n      \"value\": \"prod\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"labelContains\": \"AWS Role - Custody Operator\",\n      \"labelAlsoContains\": \"us-east-1\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sp-ad-group\",\n      \"value\": \"AWS-CUS-APP012-PROD-OP\"\n    },\n    {\n      \"action\": \"radio\",\n      \"name\": \"accessLevel\",\n      \"value\": \"break-glass\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sp-effective-date\",\n      \"value\": \"2026-12-01\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sp-expiration-date\",\n      \"value\": \"2026-12-15\"\n    },\n    {\n      \"action\": \"shadow_fill\",\n      \"shadowHost\": \"sp-approver-field\",\n      \"selector\": \"#sp-shadow-approver\",\n      \"value\": \"elena.vance@corp.internal\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='sodAttestation']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sp-justification\",\n      \"value\": \"Temporary operator access is required for the APP-012 production cutover and post-deployment settlement validation in us-east-1.\"\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_receipt\",\n      \"label\": \"SailPoint Request\",\n      \"regex\": \"^SP-REQ-\\\\d{6}$\",\n      \"saveAs\": \"sp_req\"\n    },\n    {\n      \"action\": \"goto\",\n      \"url\": \"http://localhost:5173/mock-portals/sailpoint-approve\"\n    },\n    {\n      \"action\": \"queue_select\",\n      \"listboxSelector\": \"[role='listbox'][aria-label='SailPoint approval work items']\",\n      \"optionContains\": \"{{sp_req}}\"\n    },\n    {\n      \"action\": \"radio\",\n      \"name\": \"decision_ENT-012-PROD-USE1-OP\",\n      \"value\": \"approve\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#sp-reviewer-role\",\n      \"value\": \"app-owner\"\n    },\n    {\n      \"action\": \"shadow_fill\",\n      \"shadowHost\": \"sp-esign-field\",\n      \"selector\": \"#sp-shadow-esign\",\n      \"value\": \"Elena Vance\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='sod_verified']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#sp-appr-comment\",\n      \"value\": \"Verified segregation of duties and approved temporary APP-012 operator access scoped to us-east-1.\"\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_receipt\",\n      \"label\": \"SailPoint Approve\",\n      \"regex\": \"^APPR-SP-\\\\d{6}$\"\n    },\n    {\n      \"action\": \"goto\",\n      \"url\": \"http://localhost:5173/mock-portals/jira-intake\"\n    },\n    {\n      \"action\": \"combobox_select\",\n      \"selector\": \"#jira-project-input\",\n      \"query\": \"MIG\",\n      \"optionContains\": \"MIG (#10401)\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#jira-issue-type\",\n      \"value\": \"Migration Wave Intake\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-summary\",\n      \"value\": \"[Wave W0] APP-012 AWS EKS and IAM onboarding\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-comp-filter\",\n      \"value\": \"finops-cost-tags\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"labelContains\": \"finops-cost-tags\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-comp-filter\",\n      \"value\": \"aws-eks-namespace\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"labelContains\": \"aws-eks-namespace\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-comp-filter\",\n      \"value\": \"\"\n    },\n    {\n      \"action\": \"select\",\n      \"selector\": \"#jira-assignee\",\n      \"value\": \"usr-7001\"\n    },\n    {\n      \"action\": \"radio\",\n      \"name\": \"priority\",\n      \"value\": \"P1\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-due-date\",\n      \"value\": \"2026-12-04\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-cutover-date\",\n      \"value\": \"2026-12-05\"\n    },\n    {\n      \"action\": \"fill\",\n      \"selector\": \"#jira-runbook-url\",\n      \"value\": \"https://wiki.corp.internal/runbooks/app-012\"\n    },\n    {\n      \"action\": \"contenteditable_fill\",\n      \"selector\": \"div[role='textbox'][contenteditable]\",\n      \"value\": \"Track the Wave W0 production cutover for APP-012 in us-east-1, including cost tags, EKS namespace readiness, and temporary IAM operator access.\"\n    },\n    {\n      \"action\": \"checkbox\",\n      \"selector\": \"input[name='complianceAttested']\",\n      \"checked\": true\n    },\n    {\n      \"action\": \"click\",\n      \"selector\": \"button[type='submit']\"\n    },\n    {\n      \"action\": \"assert_receipt\",\n      \"label\": \"Jira Intake\",\n      \"regex\": \"^MIG-\\\\d{4}$\"\n    }\n  ]\n}")

if __name__ == "__main__":
    main()
