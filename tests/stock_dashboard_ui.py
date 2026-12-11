"""Exercise history pagination, queue, chart scales and both exported artifacts."""
import base64
import io
import json
import os
import re
import time
from pathlib import Path
from urllib.parse import urlparse

import fitz
import openpyxl
from playwright.sync_api import expect, sync_playwright

base=os.getenv("TEST_APP_URL","http://127.0.0.1:4193")
assert urlparse(base).hostname in ("127.0.0.1","localhost")
env=(Path(__file__).resolve().parents[1]/".env.local").read_text()
project=urlparse(re.search(r"^VITE_SUPABASE_URL=(.*)$",env,re.M)[1].strip().strip('"')).hostname.split(".")[0]
user=dict(id="20000000-0000-4000-8000-000000000001",email="indicadores@example.test",aud="authenticated")
def encode(value):
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
expiry=int(time.time())+3600
session=dict(access_token=encode({"alg":"HS256"})+"."+encode({"sub":user["id"],"exp":expiry,"role":"authenticated"})+".dGVzdA",
             refresh_token="local",user=user,expires_at=expiry,token_type="bearer")
stamp="2026-12-01T10:00:00Z"
lot=dict(stock_item_id="bd",description="Balde grande",quantity=1,unit="BD",quantity_liters=20,package_volume_liters=20,package_count=1,
         package_unit="BD",source_type="NF",source_label="Nota fiscal",invoice_number="9",minimum_quantity=2,unit_price=100,
         line_total=100,sale_unit_price=120,sale_line_total=120,created_at=stamp,updated_at=stamp,status="expired",flags=["expired","low"])
small={**lot,"stock_item_id":"l","description":"Volume menor","quantity":5,"unit":"L","quantity_liters":5,"package_count":None,"package_volume_liters":None}
mass={**lot,"stock_item_id":"kg","description":"Massa","quantity":3,"unit":"KG","quantity_liters":None,"quantity_kg":3}
summary=dict(inventory_value=300,sale_inventory_value=360,sku_count=3,lot_count=3,low_count=1,out_count=0,attention_count=6,
             conversion_pending_count=1,expiring_count=0,expired_count=1)
def serve(route):
    url=urlparse(route.request.url)
    if url.hostname in ("localhost","127.0.0.1"): return route.continue_()
    rpc=url.path.split("/")[-1]
    if rpc=="agrolico_inventory_me_v1": return route.fulfill(json=dict(user_id=user["id"],email=user["email"],role="manager",display_name="Teste"))
    if rpc=="agrolico_inventory_dashboard_v2":
        p=route.request.post_data_json
        if p["p_status"]=="attention":
            assert p["p_search"]=="" and p["p_page_size"]==5
            rows=[{**lot,"stock_item_id":str(i),"description":"Alerta "+str(i)} for i in range(1,7)]
            return route.fulfill(json=dict(summary=summary,items=rows[:5] if p["p_page"]==1 else rows[5:],total=6,page=p["p_page"],page_count=2))
        return route.fulfill(json=dict(summary=summary,items=[lot,small,mass],total=3,page=1,page_count=1))
    if rpc=="agrolico_inventory_movements_v1": return route.fulfill(json=[])
    if rpc=="agrolico_inventory_movements_page_v1":
        p=route.request.post_data_json
        n=p["p_page"]
        assert n==1 or p["p_as_of"]==stamp
        rows=[dict(id=str(i),description=f"Movimento {i}",source="Painel web",quantity_delta=1,occurred_at=stamp,movement_type="in",
                   unit="L",actor="Operador",channel="painel") for i in range(1,82)]
        return route.fulfill(json=dict(items=rows[:80] if n==1 else rows[80:],total=81,as_of=stamp))
    return route.fulfill(json={},status=404)

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    page=browser.new_page(service_workers="block",viewport=dict(width=1440,height=940))
    page.set_default_timeout(12000)
    page.add_init_script(f"sessionStorage.setItem('sb-{project}-auth-token',{json.dumps(json.dumps(session))})")
    page.route("**/*",serve)
    page.goto(base)
    page.get_by_role("button",name="Visão geral",exact=True).first.click()
    liters=page.get_by_role("region",name="Saldos em L",exact=True)
    for name,width in (("Balde grande","100%"),("Volume menor","25%")):
        row=liters.get_by_role("button",name=re.compile(name))
        expect(row).to_be_visible()
        assert row.locator(".bar-track i").evaluate("e=>e.style.width")==width
    assert page.get_by_role("region",name="Saldos em KG").locator(".bar-track i").evaluate("e=>e.style.width")=="100%"
    alerts=page.get_by_role("navigation",name="Páginas dos alertas")
    expect(page.get_by_text("Alerta 1",exact=True)).to_be_visible()
    alerts.get_by_role("button",name="Próxima").click()
    expect(page.get_by_text("Alerta 6",exact=True)).to_be_visible()
    page.get_by_role("button",name="Movimentações",exact=True).click()
    pager=page.get_by_role("navigation",name="Páginas do histórico")
    expect(pager).to_contain_text("1–80 de 81")
    pager.get_by_role("button",name="Próxima").click()
    expect(pager).to_contain_text("81–81 de 81")
    expect(page.locator(".movement-summary-row").first).to_contain_text("Movimento 81")
    page.get_by_role("button",name=re.compile(r"^Estoque(?:$|[, 0-9])")).first.click()
    for fmt in ("Excel","PDF"):
        page.get_by_role("button",name="Exportar",exact=True).click()
        with page.expect_download(timeout=40000) as dl:
            page.get_by_role("menuitem",name=re.compile(fmt)).click()
        raw=dl.value.path().read_bytes()
        if fmt=="Excel":
            sheet=openpyxl.load_workbook(io.BytesIO(raw),read_only=True).active
            assert "CUSTO DO ESTOQUE" in sheet["C1"].value
            assert sheet["L10"].value=="Custo por unidade de estoque" and sheet["M10"].value=="Custo total"
            assert sheet["L11"].value==100 and sheet["M11"].value==100
        else:
            with fitz.open(stream=raw,filetype="pdf") as pdf:
                content=" ".join(" ".join(p.get_text().split()) for p in pdf)
            assert "CUSTO DO ESTOQUE" in content and "Custo unit." in content and "Custo total" in content,content[:600]
    browser.close()
print("OK: 81º movimento, alertas paginados, escalas L/kg e custos no Excel e PDF.")
