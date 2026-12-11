"""Exercise the real forms in Chromium with all remote requests intercepted."""
import base64
import json
import os
import re
import time
import uuid
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = os.environ.get("TEST_APP_URL", "http://127.0.0.1:4193")
assert urlparse(base).hostname in {"localhost", "127.0.0.1"}
env_path = Path(__file__).resolve().parents[1] / ".env.local"
api = os.getenv("VITE_SUPABASE_URL") or re.search(r"^VITE_SUPABASE_URL=(.*)$", env_path.read_text(), re.M)[1].strip().strip('"')
project = urlparse(api).hostname.split(".")[0]
actor = str(uuid.uuid4())
user = {"id": actor, "email":"teste@example.test", "aud":"authenticated"}
expiry = int(time.time()) + 3600
def encode(value):
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().strip("=")
token = encode({"alg":"HS256","typ":"JWT"}) + "." + encode({"sub":actor,"exp":expiry,"role":"authenticated"}) + ".dGVzdA"
session = {"access_token":token,"refresh_token":"test","token_type":"bearer","user":user,"expires_in":3600,"expires_at":expiry}
batch = {"stock_item_id":str(uuid.uuid4()),"description":"Balde de teste","unit":"BD","quantity":7,"package_unit":"BD",
         "package_volume_liters":20,"quantity_liters":140,"package_count":7,"source_type":"NF","status":"ok",
         "minimum_quantity":0,"unit_price":10,"sale_unit_price":16,"created_at":"2026-12-01T10:00:00Z"}
mass = {**batch,"stock_item_id":str(uuid.uuid4()),"description":"Saco de teste","unit":"UN","package_unit":"UN",
        "package_volume_liters":None,"package_mass_kg":5,"quantity_liters":None,"quantity_kg":35}
receipts, calls, stored_paths, attachments = {}, [], [], []
faults = {"upload": True,"attach": True,"adjust":True,"create":True}
unit_requests = []

def serve(route):
    url = urlparse(route.request.url)
    if url.hostname in {"localhost","127.0.0.1"}:
        return route.continue_()
    rpc = url.path.split("/")[-1]
    if rpc == "agrolico_inventory_me_v1":
        return route.fulfill(json={"user_id":actor, "role":"manager","display_name":"Teste","email":user["email"]})
    if rpc == "agrolico_inventory_dashboard_v2":
        summary = {"lot_count":2,"unpriced_count":0,"sku_count":2,"inventory_value":140,"sale_inventory_value":224,
                   "expiring_count":0,"expired_count":0,"low_count":0,"out_count":0}
        return route.fulfill(json={"summary":summary,"items":[batch,mass],"total":2,"page":1,"page_count":1})
    if rpc == "agrolico_inventory_change_unit_v1":
        p = route.request.post_data_json["p"]
        expected = {"unit":"BD","quantity":2,"cost":100,"sale":160,"minimum":1,"volume":20,"mass":None}
        if p.get("preview"):
            assert p["action"] == "convert" and p["target_unit"] == "L" and p["old_size"] == 20
            return route.fulfill(json={"success":True,"expected":expected,"quantity":40,"unit":"L",
                "cost":5,"sale":8,"minimum":20,"old_size":20,"new_size":1})
        assert p["expected"] == expected and p["reason"] == "Controlar o saldo em litros"
        unit_requests.append(p)
        if len(unit_requests) == 1:
            return route.fulfill(status=502,json={"message":"Resposta interrompida após conversão"})
        assert unit_requests[0] == p
        return route.fulfill(json={"success":True,"stock_item_id":batch["stock_item_id"],"quantity":40,"unit":"L"})
    if rpc == "agrolico_inventory_mutate_v2":
        p = route.request.post_data_json["p"]
        key = p["operation_id"]
        uuid.UUID(key)
        calls.append(p)
        if key not in receipts:
            stock_id = p.get("stock_item_id") or str(uuid.uuid4())
            if p["action"] == "adjust" and faults.pop("resize",False):
                assert p["quantity_unit"] == "BD" and p["expected_package_size"] == 20
                batch["package_volume_liters"] = 25
                batch["quantity_liters"] = batch["quantity"] * 25
                return route.fulfill(status=500,json={"code":"40001","message":"Atualize o saldo para conferir a nova capacidade."})
            receipts[key] = {"stock_item_id":stock_id,"success":True}
            if p["action"] == "adjust":
                lot = batch if stock_id == batch["stock_item_id"] else mass
                factor = p["expected_package_size"] if p["quantity_unit"] != p["expected_stock_unit"] else 1
                assert p["expected_stock_unit"] == lot["unit"]
                assert p["expected_measure_unit"] == ("L" if lot.get("package_volume_liters") else "KG")
                assert p["expected_package_size"] == (lot.get("package_volume_liters") or lot["package_mass_kg"])
                assert p["expected_quantity"] == lot["quantity"]
                lot["quantity"] = round(lot["quantity"] - p["quantity"]/factor,4)
                lot["package_count"] = lot["quantity"]
                if lot.get("package_mass_kg"):
                    lot["quantity_kg"] = lot["quantity"] * lot["package_mass_kg"]
                else:
                    lot["quantity_liters"] = lot["quantity"] * lot["package_volume_liters"]
            if faults.pop(p["action"],False):
                return route.fulfill(status=502,json={"message":"Resposta interrompida"})
        return route.fulfill(json=receipts[key])
    if "/storage/v1/object/agrolico-inventory-documents/" in url.path:
        assert route.request.method == "POST"
        if url.path in stored_paths:
            return route.fulfill(status=409,json={"message":"The resource already exists","error":"Duplicate","statusCode":"409"})
        stored_paths.append(url.path)
        if url.path.endswith("nota-2.pdf") and faults.pop("upload",False):
            return route.fulfill(status=502,json={"message":"Envio temporariamente indisponível","error":"BadGateway"})
        return route.fulfill(json={"Key":url.path})
    if rpc == "agrolico_inventory_attach_document_v1":
        p = route.request.post_data_json["p"]
        attachments.append(p["storage_object_path"])
        if p["file_name"] == "nota-2.pdf" and faults.pop("attach",False):
            return route.fulfill(status=502,json={"message":"Resposta de vínculo interrompida"})
        return route.fulfill(json={"success":True,"document_id":"doc"})
    if rpc == "agrolico_inventory_movements_v1":
        return route.fulfill(json=[])
    return route.fulfill(json={})

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("PLAYWRIGHT_CHROMIUM_EXECUTABLE"))
    page = browser.new_page(viewport={"width":1280,"height":900}, service_workers="block")
    page.set_default_timeout(6000)
    errors = []
    page.on("pageerror",lambda exc:errors.append(str(exc)))
    page.route("**/*",serve)
    page.add_init_script(f"sessionStorage.setItem('sb-{project}-auth-token',{json.dumps(json.dumps(session))});")
    def inventory():
        page.goto(base)
        page.get_by_role("button",name=re.compile(r"^Estoque(?:$|[, 0-9])")).first.click()
    dialog = page.get_by_role("dialog")
    inventory()
    page.get_by_role("button",name="Novo item").click()
    dialog.get_by_label("Descrição do produto").fill("Produto com notas")
    dialog.get_by_label("Quantidade inicial").fill("7")
    dialog.get_by_label("Custo unitário").fill("10")
    dialog.locator('input[type="file"]').set_input_files([
        {"name":f"nota-{i}.pdf","mimeType":"application/pdf","buffer":b"%PDF-1.4 fixture"} for i in (1,2)
    ])
    dialog.get_by_role("button",name="Salvar alteração").click()
    expect(dialog.get_by_role("button",name="Retomar operação")).to_be_visible()
    inventory()
    page.get_by_role("button",name="Novo item").click()
    dialog.get_by_role("button",name="Retomar operação").click()
    expect(dialog.get_by_role("alert")).to_contain_text("Envio temporariamente")
    assert len(calls) == 2 and calls[0] == calls[1]
    assert len(receipts) == len(attachments) == 1 and len(stored_paths) == 2
    inventory()
    page.get_by_role("button",name="Novo item").click()
    dialog.get_by_role("button",name="Retomar envio").click()
    expect(dialog.get_by_role("alert")).to_contain_text("vínculo interrompida")
    dialog.get_by_role("button",name="Retomar envio").click()
    expect(dialog).to_have_count(0)
    assert len(calls) == 2 and len(receipts) == 1
    assert len(stored_paths) == 2 and len(set(stored_paths)) == 2
    assert len(attachments) == 3 and attachments[1] == attachments[2]
    def adjustment(product, unit, amount, balance):
        page.get_by_role("row").filter(has_text=product).get_by_title("Movimentar saldo").click()
        dialog.get_by_role("button",name="Saída").click()
        dialog.get_by_label("Unidade da movimentação").select_option(unit)
        dialog.get_by_label(f"Quantidade ({unit})",exact=True).fill(amount)
        expect(dialog.get_by_text("Saldo após movimentar:",exact=False)).to_contain_text(balance)
        dialog.get_by_label("Motivo da movimentação").fill("Teste de contagem")
        dialog.get_by_role("button",name="Salvar alteração").click()
    adjustment("Balde de teste","L","2","6,9 BD · 138 L")
    expect(dialog.get_by_role("button",name="Retomar operação")).to_be_visible()
    inventory()
    page.get_by_role("row").filter(has_text="Balde de teste").get_by_title("Movimentar saldo").click()
    dialog.get_by_role("button",name="Retomar operação").click()
    expect(dialog).to_have_count(0)
    assert calls[2] == calls[3] and batch["quantity"] == 6.9
    adjustment("Balde de teste","BD","2","4,9 BD · 98 L")
    expect(dialog).to_have_count(0)
    adjustment("Saco de teste","KG","2","6,6 UN · 33 KG")
    expect(dialog).to_have_count(0)
    assert len(receipts) == 4 and len(calls) == 6
    assert [p["expected_package_size"] for p in calls[2:]] == [20,20,20,5]
    faults["resize"] = True
    adjustment("Balde de teste","BD","2","2,9 BD · 58 L")
    expect(dialog.get_by_role("alert")).to_contain_text("Atualize o saldo")
    assert len(receipts) == 4
    dialog.get_by_role("button",name="Atualizar saldo").click()
    expect(page.get_by_role("row").filter(has_text="Balde de teste")).to_contain_text("122,5 L")
    adjustment("Balde de teste","BD","2","2,9 BD · 72,5 L")
    expect(dialog).to_have_count(0)
    assert calls[-1]["operation_id"] != calls[-2]["operation_id"] and calls[-1]["expected_package_size"] == 25
    assert len(receipts) == 5 and batch["quantity"] == 2.9
    batch.update(quantity=2, package_count=2, package_volume_liters=20, quantity_liters=40, unit_price=100, sale_unit_price=160, minimum_quantity=1)
    def open_edit():
        inventory()
        page.get_by_role("row").filter(has_text="Balde de teste").get_by_title("Editar item").click()
        assert dialog.get_by_label("Unidade",exact=True).get_attribute("readonly") is not None
    open_edit()
    convert_button = dialog.get_by_role("button",name="Alterar unidade do lote")
    description = dialog.get_by_label("Descrição do produto")
    description.fill("Alteração em andamento")
    expect(convert_button).to_be_disabled()
    expect(dialog.get_by_role("status")).to_contain_text("salve a edição e os anexos")
    description.fill("Balde de teste")
    expect(convert_button).to_be_enabled()
    attachments_input = dialog.locator('input[type="file"]')
    attachments_input.set_input_files({"name":"rascunho.pdf","mimeType":"application/pdf","buffer":b"%PDF-1.4 fixture"})
    expect(convert_button).to_be_disabled()
    expect(dialog).to_contain_text("rascunho.pdf")
    attachments_input.set_input_files([])
    convert_button.click()
    dialog.get_by_role("button",name="Calcular prévia").click()
    expect(dialog).to_contain_text("Saldo: 2 BD → 40 L")
    expect(dialog).to_contain_text("Custo unitário: R$ 100 → R$ 5")
    expect(dialog).to_contain_text("Preço de venda unitário: R$ 160 → R$ 8")
    expect(dialog).to_contain_text("Estoque mínimo: 1 BD → 20 L")
    expect(dialog.get_by_role("button",name="Confirmar alteração")).to_be_disabled()
    dialog.get_by_label("Justificativa").fill("Controlar o saldo em litros")
    dialog.get_by_role("button",name="Confirmar alteração").click()
    expect(dialog.get_by_role("button",name="Retomar alteração")).to_be_visible()
    open_edit()
    convert_button.click()
    dialog.get_by_role("button",name="Retomar alteração").click()
    expect(dialog).to_have_count(0)
    assert len(unit_requests) == 2
    assert not errors,errors
    browser.close()
print("OK: cadastro único, retomada após recarga, anexos parciais e ajustes em L/BD/KG")
