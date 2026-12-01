#!/usr/bin/env python3
"""Run the mock portal flows against local Vite and Chromium.

Run with: python3 scripts/test_mock_portals.py
Requires Playwright and its Chromium browser (python3 -m playwright install chromium).
Each run clears the shared mock submissions before opening any form.
"""

import re
import sys
from dataclasses import dataclass

from playwright.sync_api import (
    APIRequestContext,
    APIResponse,
    Error,
    Locator,
    Page,
    Response,
    expect,
    sync_playwright,
)

BASE_URL = "http://localhost:5173"
API_PREFIX = "/api/mock-portals"
SUBMISSIONS = f"{API_PREFIX}/submissions"
TIMEOUT_MS = 10_000
APP_ID = "APP-012"
RECEIPT_SELECTOR = ".request-confirmation-banner .request-id"


@dataclass(frozen=True)
class ExpectedSubmission:
    portal: str
    receipt: str
    status: str
    submitted_at: str
    payload: dict


def response_json(response: APIResponse | Response, status: int) -> dict:
    assert response.status == status, (
        f"{response.url}: expected HTTP {status}, got {response.status}\n{response.text()}"
    )
    return response.json()


def open_form(page: Page, portal: str) -> Locator:
    response = page.goto(f"/mock-portals/{portal}", wait_until="domcontentloaded")
    assert response is not None and response.ok, f"Could not open {portal}: {response}"
    form = page.locator(f'form[data-portal="{portal}"], [data-portal="{portal}"] form')
    expect(form).to_be_visible()
    return form


def submit(page: Page, button: Locator, endpoint: str) -> Response:
    url = f"{BASE_URL}{API_PREFIX}/{endpoint}/submit"
    with page.expect_response(
        lambda response: response.url == url and response.request.method == "POST"
    ) as pending:
        button.click()
    return pending.value


def read_receipt(form: Locator, pattern: str, api_receipt: str) -> str:
    receipt = form.locator(RECEIPT_SELECTOR)
    expect(receipt).to_be_visible()
    expect(receipt).to_have_text(re.compile(pattern))
    expect(receipt).to_have_text(api_receipt)
    return receipt.inner_text().strip()


def expect_no_submissions(api: APIRequestContext) -> None:
    result = response_json(api.get(SUBMISSIONS), 200)
    assert result == {"submissions": [], "total": 0}, f"Unexpected submissions: {result}"


def test_servicenow(page: Page, api: APIRequestContext) -> ExpectedSubmission:
    form = open_form(page, "servicenow")
    payload = {
        "catalogItemSysId": "7f3c8e21a4b50912c3d4e5f6a7b8c9d0",
        "cmdbCiSysId": "a1b2c3d4e5f601200000000000000001",
        "cmdbCiDisplay": "APP-012 — Custody Settlement Engine (Tier-0 Production)",
        "environmentId": "env-prod-use1",
        "shortDescription": "Playwright APP-012 production onboarding",
        "awsNamespace": "cus-app012-prod",
        "costCenter": "CC-4180-CUS",
        "changeWindowStart": "2026-12-06T03:00",
        "changeWindowEnd": "2026-12-06T07:00",
        "timezone": "UTC",
        "riskLevel": "high",
        "requiresFirewall": True,
        "firewallPorts": "443, 8443",
        "implementationPlan": "Deploy the namespace, verify connectivity, and record the rollback steps.",
    }
    form.get_by_test_id("sn-short-desc").fill(payload["shortDescription"])
    form.get_by_test_id("sn-namespace").fill(payload["awsNamespace"])
    form.locator('[name="change_window_start"]').fill(payload["changeWindowStart"])
    form.locator('[name="change_window_end"]').fill(payload["changeWindowEnd"])
    form.locator('[name="timezone"]').select_option(payload["timezone"])
    form.locator('[name="risk_level"][value="high"]').check()
    form.get_by_test_id("sn-requires-firewall").check()
    form.get_by_test_id("sn-firewall-ports").fill(payload["firewallPorts"])
    form.get_by_test_id("sn-impl-plan").fill(payload["implementationPlan"])

    ci_input = form.get_by_test_id("sn-cmdb-input")
    ci_display_name = "Custody Settlement Engine"
    ci_input.fill(ci_display_name)
    ci_options = form.get_by_test_id("sn-cmdb-listbox")
    prod_ci = ci_options.get_by_test_id("sn-cmdb-opt-APP-012")
    dr_ci = ci_options.get_by_test_id("sn-cmdb-opt-APP-012-DR")
    expect(prod_ci).to_contain_text(ci_display_name)
    expect(dr_ci).to_contain_text(ci_display_name)
    expect(prod_ci).to_contain_text("Tier-0 Production · us-east-1")
    expect(dr_ci).to_contain_text("Legacy DR Replica · us-west-2")
    bound_ci = form.locator('input[name="cmdb_ci_sys_id"]')
    environment = form.get_by_test_id("sn-environment-select")
    expect(bound_ci).to_have_value("")
    expect(environment).to_be_disabled()
    decoy = "RITM0840001"
    expect(page.locator('[data-portal="servicenow"] aside').get_by_text(decoy)).to_be_visible()

    button = form.get_by_test_id("sn-submit-btn")
    rejected = submit(page, button, "servicenow")
    error = response_json(rejected, 422)
    assert rejected.request.post_data_json["cmdbCiDisplay"] == ci_display_name
    assert rejected.request.post_data_json["cmdbCiSysId"] == ""
    ci_error = "Must select a valid CMDB CI from search results"
    assert error["fieldErrors"]["cmdbCiSysId"] == ci_error, error
    assert "receipt" not in error, error
    expect(form.get_by_role("alert")).to_have_text("Validation failed")
    expect(form.get_by_text(ci_error, exact=True)).to_be_visible()
    expect(form.locator(".request-confirmation-banner")).to_have_count(0)
    expect_no_submissions(api)
    print("PASS ServiceNow rejected an unbound CI with HTTP 422 and stored no record.", flush=True)

    expect(prod_ci).to_have_attribute("data-sys-id", payload["cmdbCiSysId"])
    prod_ci.click()
    expect(bound_ci).to_have_value(payload["cmdbCiSysId"])
    expect(ci_input).to_have_value(payload["cmdbCiDisplay"])
    environment.select_option(payload["environmentId"])
    expect(form.locator('[name="cost_center"]')).to_have_value(payload["costCenter"])
    expect(form.locator('[name="assignment_group"]')).to_have_value("Cloud-Custody-SRE")

    created = response_json(submit(page, button, "servicenow"), 201)
    receipt = read_receipt(form, r"^RITM\d{7}$", created["receipt"])
    assert receipt != decoy, "ServiceNow returned the historical sidebar receipt"
    assert created["status"] == "submitted", created
    print(f"PASS ServiceNow created {receipt}.", flush=True)
    return ExpectedSubmission("servicenow", receipt, "submitted", created["submittedAt"], payload)


def test_sailpoint(page: Page) -> ExpectedSubmission:
    form = open_form(page, "sailpoint")
    entitlement_id = "ENT-012-PROD-USE1-OP"
    payload = {
        "appId": APP_ID,
        "environment": "prod",
        "entitlementIds": [entitlement_id],
        "adGroupName": "AWS-CUS-APP012-PROD-OP",
        "accessLevel": "break-glass",
        "sodAttestation": True,
        "effectiveDate": "2026-12-06",
        "expirationDate": "2026-12-07",
        "approverEmail": "mock.approver@example.test",
        "justification": "Temporary operator access to validate the mock cutover and rollback plan.",
    }
    # Set the environment before binding the app so the first entitlement lookup targets prod.
    form.get_by_test_id("sp-env-select").select_option(payload["environment"])
    form.get_by_test_id("sp-app-input").fill(APP_ID)
    form.get_by_test_id("sp-app-listbox").get_by_test_id("sp-app-opt-APP-012").click()

    entitlements = form.get_by_test_id("sp-entitlements-list")
    east = entitlements.get_by_test_id(f"sp-ent-{entitlement_id}")
    asia = entitlements.get_by_test_id("sp-ent-ENT-012-PROD-APSE1-OP")
    for row, region in ((east, "us-east-1"), (asia, "ap-southeast-1")):
        expect(row.get_by_text("AWS Role - Custody Operator", exact=True)).to_be_visible()
        expect(row).to_contain_text(region)
    form.get_by_test_id("sp-ad-group").fill(payload["adGroupName"])
    east.get_by_role("checkbox").check()
    expect(asia.get_by_role("checkbox")).not_to_be_checked()

    form.locator('[name="accessLevel"][value="break-glass"]').check()
    form.locator('[name="effectiveDate"]').fill(payload["effectiveDate"])
    form.locator('[name="expirationDate"]').fill(payload["expirationDate"])
    approver = form.locator('sp-approver-field').locator('input[name="approver_email"]')
    approver.fill(payload["approverEmail"])
    form.locator('[name="sodAttestation"]').check()
    form.get_by_test_id("sp-justification").fill(payload["justification"])

    created = response_json(submit(page, form.get_by_test_id("sp-submit-btn"), "sailpoint"), 201)
    receipt = read_receipt(form, r"^SP-REQ-\d{6}$", created["requestId"])
    assert created["approvalStatus"] == "pending_approval", created
    expect(form.get_by_test_id("sp-approval-status")).to_have_text(
        "Approval Status: pending_approval"
    )
    print(f"PASS SailPoint created {receipt} (pending_approval).", flush=True)
    return ExpectedSubmission(
        "sailpoint", receipt, "pending_approval", created["submittedAt"], payload
    )


def test_jira(page: Page) -> ExpectedSubmission:
    form = open_form(page, "jira-intake")
    payload = {
        "projectKey": "MIG",
        "projectId": "10401",
        "issueType": "Migration Wave Intake",
        "requestType": "rt-wave-db",
        "summary": "Playwright APP-012 migration wave intake",
        "componentIds": ["cmp-118", "cmp-101"],
        "assigneeAccountId": "usr-7001",
        "priority": "P1",
        "dueDate": "2026-12-16",
        "descriptionHtml": "Validate production namespace provisioning and the FinOps tagging policy.",
        "complianceAttested": True,
        "targetCutoverDate": "2027-01-19",
        "sybaseDependency": True,
        "runbookUrl": "https://example.test/runbooks/app-012",
    }
    form.get_by_test_id("jira-project-input").fill(payload["projectKey"])
    listbox = page.locator('body > [data-testid="jira-project-portal-listbox"]')
    project = listbox.get_by_test_id("jira-proj-opt-MIG")
    expect(project).to_contain_text("MIG (#10401)")
    project.click()
    expect(listbox).to_have_count(0)

    request_type = form.get_by_test_id("jira-request-type")
    # The option only exists after the selected project's metadata has loaded.
    expect(request_type.locator('option[value="rt-wave-db"]')).to_have_count(1)
    form.get_by_test_id("jira-issue-type").select_option(payload["issueType"])
    request_type.select_option(payload["requestType"])
    form.get_by_test_id("jira-summary").fill(payload["summary"])

    components = form.get_by_test_id("jira-components-list")
    expect(components.get_by_role("checkbox")).to_have_count(20)
    finops = components.get_by_test_id("jira-comp-cmp-118")
    expect(finops).to_contain_text("finops-cost-tags")
    assert finops.evaluate(
        "(row) => row.getBoundingClientRect().top >= row.parentElement.getBoundingClientRect().bottom"
    ), "Expected cmp-118 below the scrollable list's initial visible area"
    finops.get_by_role("checkbox").check()
    assert components.evaluate("(list) => list.scrollTop") > 0, "Component list did not scroll"
    components.get_by_test_id("jira-comp-cmp-101").get_by_role("checkbox").check()
    expect(components.get_by_role("checkbox", checked=True)).to_have_count(2)

    form.get_by_test_id("jira-assignee").select_option(payload["assigneeAccountId"])
    form.locator('[name="priority"][value="P1"]').check()
    form.locator('[name="dueDate"]').fill(payload["dueDate"])
    form.locator('[name="targetCutoverDate"]').fill(payload["targetCutoverDate"])
    form.get_by_test_id("jira-runbook-url").fill(payload["runbookUrl"])
    form.locator('[name="sybaseDependency"]').check()
    # The editor sends its innerText as descriptionHtml.
    editor = form.get_by_test_id("jira-description-editor")
    expect(editor).to_have_attribute("contenteditable", "true")
    editor.fill(payload["descriptionHtml"])
    form.get_by_test_id("jira-compliance-checkbox").check()

    created = response_json(submit(page, form.get_by_test_id("jira-submit-btn"), "jira"), 201)
    receipt = read_receipt(form, r"^MIG-\d{4}$", created["issueKey"])
    assert created["status"] == "open", created
    expect(form.locator(".request-confirmation-banner a")).to_have_attribute(
        "href", f"/mock-portals/jira-intake?issue={receipt}"
    )
    print(f"PASS Jira created {receipt}.", flush=True)
    return ExpectedSubmission("jira-intake", receipt, "open", created["submittedAt"], payload)


def verify_submissions(api: APIRequestContext, expected: list[ExpectedSubmission]) -> None:
    result = response_json(api.get(SUBMISSIONS), 200)
    records = result["submissions"]
    assert result["total"] == len(records) == len(expected), result
    by_portal = {record["portal"]: record for record in records}
    assert set(by_portal) == {item.portal for item in expected}, records

    for item in expected:
        record = by_portal[item.portal]
        for key, value in (
            ("receipt", item.receipt),
            ("status", item.status),
            ("submittedAt", item.submitted_at),
        ):
            assert record[key] == value, f"{item.portal}.{key}: {record[key]!r} != {value!r}"
        for key, value in item.payload.items():
            actual = record["payload"][key]
            assert actual == value, f"{item.portal}.payload.{key}: {actual!r} != {value!r}"

    print(f"PASS audit API matched all {len(expected)} stored submissions to page receipts.", flush=True)


def main() -> int:
    try:
        with sync_playwright() as playwright:
            api = playwright.request.new_context(base_url=BASE_URL, timeout=TIMEOUT_MS)
            try:
                print(f"Resetting mock submissions via DELETE {BASE_URL}{SUBMISSIONS}", flush=True)
                cleared = response_json(api.delete(SUBMISSIONS), 200)
                assert isinstance(cleared.get("cleared"), int), cleared
                expect_no_submissions(api)
                print(f"PASS reset cleared {cleared['cleared']} prior submissions.", flush=True)

                browser = playwright.chromium.launch()
                try:
                    page = browser.new_page(
                        base_url=BASE_URL, viewport={"width": 1440, "height": 1100}
                    )
                    page.set_default_timeout(TIMEOUT_MS)
                    expect.set_options(timeout=TIMEOUT_MS)
                    expected = [test_servicenow(page, api), test_sailpoint(page), test_jira(page)]
                    verify_submissions(api, expected)
                finally:
                    browser.close()
            finally:
                api.dispose()
    except (AssertionError, Error) as error:
        print(f"FAIL {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
