#!/usr/bin/env python3
"""
Extractor liviano de facturas electrónicas colombianas (DIAN UBL 2.1).
Lee un archivo .zip o .xml y devuelve un JSON compacto con emisor, fecha,
total y lista de ítems (sin firmas digitales ni metadatos pesados).

Uso:
  python3 scripts/parse-dian-invoice.py <ruta_archivo.zip|xml> [--cleanup]
"""
import json
import os
import sys
import zipfile
import xml.etree.ElementTree as ET

MAX_ITEMS = 30
MAX_NAME_LEN = 100


def local_name(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def find_first_text(elem, path_names):
    """Busca recursivamente una ruta de nombres locales (sin importar namespaces)."""
    if not path_names:
        return (elem.text or "").strip() if elem is not None else ""
    target = path_names[0]
    for child in elem.iter():
        if local_name(child.tag) == target:
            if len(path_names) == 1:
                text = (child.text or "").strip()
                if text:
                    return text
            else:
                res = find_first_text(child, path_names[1:])
                if res:
                    return res
    return ""


def parse_number(value: str):
    if not value:
        return None
    try:
        num = float(value.replace(",", "").strip())
        return round(num, 2)
    except ValueError:
        return None


def unwrap_attached_document(root):
    """En Colombia, la DIAN suele envolver el <Invoice> dentro de <AttachedDocument>/<cbc:Description>."""
    if local_name(root.tag) != "AttachedDocument":
        return root
    for elem in root.iter():
        if local_name(elem.tag) == "Description" and elem.text:
            candidate = elem.text.strip()
            if "<Invoice" in candidate or "<CreditNote" in candidate or "<DebitNote" in candidate:
                try:
                    return ET.fromstring(candidate.encode("utf-8"))
                except ET.ParseError:
                    continue
    return root


def extract_invoice_data(xml_bytes: bytes) -> dict:
    root = ET.fromstring(xml_bytes)
    root = unwrap_attached_document(root)

    supplier = (
        find_first_text(root, ["AccountingSupplierParty", "RegistrationName"])
        or find_first_text(root, ["AccountingSupplierParty", "PartyName", "Name"])
        or find_first_text(root, ["SenderParty", "RegistrationName"])
    )
    issue_date = find_first_text(root, ["IssueDate"])
    total_str = (
        find_first_text(root, ["LegalMonetaryTotal", "PayableAmount"])
        or find_first_text(root, ["LegalMonetaryTotal", "TaxInclusiveAmount"])
        or find_first_text(root, ["LegalMonetaryTotal", "LineExtensionAmount"])
    )
    total = parse_number(total_str)

    items = []
    for elem in root.iter():
        if local_name(elem.tag) not in ("InvoiceLine", "CreditNoteLine", "DebitNoteLine"):
            continue
        name = (
            find_first_text(elem, ["Item", "Description"])
            or find_first_text(elem, ["Item", "Name"])
        )
        if not name:
            continue
        name = " ".join(name.split())[:MAX_NAME_LEN]
        qty_val = parse_number(
            find_first_text(elem, ["InvoicedQuantity"])
            or find_first_text(elem, ["CreditedQuantity"])
            or find_first_text(elem, ["DebitedQuantity"])
        )
        qty = int(qty_val) if qty_val is not None and qty_val == int(qty_val) else (qty_val or 1)

        line_amount = parse_number(find_first_text(elem, ["LineExtensionAmount"]))
        unit_price = parse_number(find_first_text(elem, ["Price", "PriceAmount"]))
        price = line_amount if line_amount is not None else (unit_price or 0)

        items.append({
            "name": name,
            "qty": qty,
            "price": round(price)
        })
        if len(items) >= MAX_ITEMS:
            break

    return {
        "supplier": supplier,
        "date": issue_date,
        "total": round(total) if total is not None else None,
        "items": items
    }


def read_xml_bytes(file_path: str) -> bytes:
    if zipfile.is_zipfile(file_path):
        with zipfile.ZipFile(file_path, "r") as zf:
            xml_names = [n for n in zf.namelist() if n.lower().endswith(".xml") and not n.startswith("__MACOSX")]
            if not xml_names:
                raise ValueError("El archivo ZIP no contiene ningún XML.")
            # Preferir XML que parezca factura (fv/ad/invoice) sobre otros
            xml_names.sort(key=lambda n: (0 if any(k in n.lower() for k in ("fv", "ad", "inv", "fac")) else 1, len(n)))
            return zf.read(xml_names[0])
    with open(file_path, "rb") as f:
        return f.read()


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Uso: parse-dian-invoice.py <archivo.zip|xml> [--cleanup]"}))
        sys.exit(1)

    file_path = sys.argv[1]
    cleanup = "--cleanup" in sys.argv[2:]

    try:
        xml_bytes = read_xml_bytes(file_path)
        data = extract_invoice_data(xml_bytes)
        print(json.dumps(data, ensure_ascii=False))
    except Exception as exc:
        print(json.dumps({"error": str(exc)}, ensure_ascii=False))
        sys.exit(1)
    finally:
        if cleanup and os.path.exists(file_path):
            try:
                os.remove(file_path)
            except OSError:
                pass


if __name__ == "__main__":
    main()
