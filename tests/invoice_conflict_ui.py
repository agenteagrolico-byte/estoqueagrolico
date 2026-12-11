"""Two operators edit the same invoice. Intercept every remote request."""
import base64
import copy
import json
import os
import re
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect, sync_playwright

base = os.environ.get("TEST_APP_URL", "http://127.0.0.1:4194")
assert urlparse(base).hostname in {"127.0.0.1", "localhost"}
env = (Path(__file__).resolve().parents[1] / ".env.local").read_text()
project = urlparse(re.search(r"^VITE_SUPABASE_URL=(.*)$", env, re.M)[1].strip().strip('"')).hostname.split(".")[0]
now = "2026-12-01T09:00:00Z"
doc = {"id":str(uuid.uuid4()),"invoice_number":"22422","invoice_series":"1","issuer_name":"Emitente original",
       "panel_validation_status":"pending","workflow_status":"pending","invoice_total":20,"issued_on":"2026-12-01","updated_at":now}
line = {"id":str(uuid.uuid4()),"item_index":1,"quantity":1,"unit":"UN","description":"Produto inicial",
        "stock_registered":False,"unit_price":20,"line_total":20,"tax_details":{}}
saved = {"revision":"1","document":doc,"items":[line],"sources":[],"history":[]}
attempts = []

def operator(browser):
    actor = str(uuid.uuid4())
    user = {"id":actor,"email":"operador@example.test","aud":"authenticated"}
    def encode(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
    expiry = int(time.time()) + 3600
    token = encode({"alg":"HS256","typ":"JWT"})+"."+encode({"sub":actor,"exp":expiry,"role":"authenticated"})+".dGVzdA"
    session = {"access_token":token,"refresh_token":"teste","token_type":"bearer","user":user,"expires_at":expiry,"expires_in":3600}
    page=browser.new_page(service_workers="block", viewport={"width":1320,"height":900})
    page.set_default_timeout(8000)
    page.add_init_script(f"sessionStorage.setItem('sb-{project}-auth-token',{json.dumps(json.dumps(session))});")
    def serve(route):
        url=urlparse(route.request.url)
        if url.hostname in {"127.0.0.1","localhost"}: return route.continue_()
        rpc=url.path.split("/")[-1]
        if rpc=="agrolico_inventory_me_v1": return route.fulfill(json={"user_id":actor,"role":"manager","display_name":"Operador","email":user["email"]})
        if rpc=="agrolico_inventory_dashboard_v2": return route.fulfill(json={"summary":{},"items":[],"total":0,"page":1,"page_count":1})
        if rpc=="agrolico_inventory_invoices_v2":
            row={**saved["document"],"item_count":1,"stocked_item_count":0,"unreadable_count":0,"issue_count":0,"source_count":0}
            return route.fulfill(json={"summary":{"total":1,"pending":1,"approved":0,"rejected":0},"invoices":[row],"total":1,"page":1,"page_count":1})
        if rpc=="agrolico_inventory_invoice_detail_v1": return route.fulfill(json=saved)
        if rpc=="agrolico_inventory_update_invoice_v1":
            p=route.request.post_data_json["p"]
            attempts.append((actor,p))
            if p["expected_revision"]!=saved["revision"]:
                return route.fulfill(json={"success":False,"conflict":True,"current":copy.deepcopy(saved)})
            saved.update(document=p["document"],items=p["items"],revision=str(int(saved["revision"])+1))
            return route.fulfill(json={"success":True})
        return route.fulfill(status=404,json={})
    page.route("**/*",serve)
    page.goto(base)
    page.get_by_role("button",name="Notas fiscais",exact=True).click()
    page.get_by_role("button",name="Abrir NF 22422").click()
    return page

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    a=operator(browser); b=operator(browser)
    reason="Motivo da correção ou decisão"; save="Salvar correções"
    a.get_by_label("Razão social do emitente").fill("Emitente A")
    a.get_by_label(reason).fill("Conferência pelo operador A")
    b.get_by_label("Código do fornecedor").fill("COD-B")
    b.get_by_label(reason).fill("Conferência pelo operador B")
    a.get_by_role("button",name=save).click()
    expect(a.get_by_role("button",name=save)).to_be_disabled()
    b.get_by_role("button",name=save).click()
    expect(b.get_by_role("alert")).to_contain_text("A nota mudou")
    expect(b.get_by_label("Razão social do emitente")).to_have_value("Emitente A")
    expect(b.get_by_label("Código do fornecedor")).to_have_value("COD-B")
    expect(b.get_by_label(reason)).to_have_value("Conferência pelo operador B")
    b.get_by_role("button",name=save).click()
    expect(b.get_by_role("button",name=save)).to_be_disabled()
    assert saved["document"]["issuer_name"]=="Emitente A" and saved["items"][0]["supplier_product_code"]=="COD-B"
    a.get_by_label("Código do fornecedor").fill("COD-A")
    a.get_by_label(reason).fill("Nova verificação do código")
    a.get_by_role("button",name=save).click()
    expect(a.get_by_role("button",name=save)).to_be_disabled()
    expect(a.get_by_role("alert")).to_contain_text("Item 1 · Código do fornecedor")
    expect(a.get_by_role("alert")).to_contain_text("Versão atual · COD-B")
    expect(a.get_by_role("alert")).to_contain_text("Sua edição · COD-A")
    a.get_by_role("button",name="Manter minha edição").click()
    a.get_by_role("button",name=save).click()
    expect(a.get_by_role("button",name=save)).to_be_disabled()
    assert saved["items"][0]["supplier_product_code"]=="COD-A" and saved["document"]["issuer_name"]=="Emitente A"
    assert [p["expected_revision"] for _,p in attempts]==["1","1","2","2","3"]
    browser.close()
print("OK: duas sessões, cabeçalho e linha preservados, campo conflitante conciliado explicitamente.")
