"""
Gera js/foods-taco.js a partir da TACO (Tabela Brasileira de Composição de
Alimentos, 4ª ed., NEPA/UNICAMP, 2011), nos CSVs do projeto
github.com/raulfdm/taco-api (pasta references/csv, licença MIT).

Uso:
    python tools/taco_to_js.py <pasta-com-os-csv>

Arquivos esperados na pasta: food.csv, nutrients.csv, fatty-acids.csv.
Valores por 100 g de parte comestível. Campos vazios ("NA", "Tr") viram null.
"""
import csv
import json
import sys
from pathlib import Path

src = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
out = Path(__file__).resolve().parent.parent / "js" / "foods-taco.js"

# Ordem das colunas no arquivo gerado (curta, para o arquivo ficar pequeno).
FIELDS = [
    ("kcal", "kcal"), ("p", "protein"), ("c", "carbohydrates"), ("f", "lipids"),
    ("fib", "dietaryFiber"), ("chol", "cholesterol"),
    ("ca", "calcium"), ("mg", "magnesium"), ("mn", "manganese"), ("phos", "phosphorus"),
    ("fe", "iron"), ("na", "sodium"), ("k", "potassium"), ("cu", "copper"), ("zn", "zinc"),
    ("vitA", None), ("b1", "thiamin"), ("b2", "riboflavin"), ("b6", "pyridoxine"),
    ("b3", "niacin"), ("vitC", "vitaminC"),
    ("sat", "saturated"), ("mono", "monounsaturated"), ("poly", "polyunsaturated"),
]


def num(v):
    v = (v or "").strip()
    if not v:
        return None
    try:
        n = float(v)
    except ValueError:
        return None
    return int(n) if n == int(n) else round(n, 2)


foods = {r["id"]: r for r in csv.DictReader(open(src / "food.csv", encoding="utf-8"))}
nutr = {r["foodId"]: r for r in csv.DictReader(open(src / "nutrients.csv", encoding="utf-8"))}
fat = {r["foodId"]: r for r in csv.DictReader(open(src / "fatty-acids.csv", encoding="utf-8"))}

# Itens sem energia/macros no CSV, mas comuns demais para faltar: completados com
# valores típicos de rótulo brasileiro (por 100 g). Os minerais continuam os da TACO.
FILL = {
    "457": {"kcal": "35", "protein": "3.2", "carbohydrates": "4.9", "lipids": "0.2"},  # leite desnatado UHT
    "458": {"kcal": "59", "protein": "3.0", "carbohydrates": "4.5", "lipids": "3.1"},  # leite integral
}

rows = []
for fid, f in foods.items():
    n = dict(nutr.get(fid, {}))
    for k, v in FILL.get(fid, {}).items():
        if not num(n.get(k)):
            n[k] = v
    a = fat.get(fid, {})
    if num(n.get("kcal")) is None:
        continue  # sem energia: item incompleto na tabela
    vals = []
    for key, col in FIELDS:
        if key == "vitA":  # RAE quando houver; senão RE; senão retinol (µg)
            v = num(n.get("rae")) or num(n.get("re")) or num(n.get("retinol"))
        elif key in ("sat", "mono", "poly"):
            v = num(a.get(col))
        else:
            v = num(n.get(col))
        vals.append(v)
    rows.append([int(fid), int(f["categoryId"]), f["name"].strip()] + vals)

rows.sort(key=lambda r: r[0])
header = (
    "/* Gerado por tools/taco_to_js.py — não edite à mão.\n"
    " * TACO: Tabela Brasileira de Composição de Alimentos, 4ª ed. revisada e ampliada,\n"
    " * NEPA/UNICAMP, 2011. Valores por 100 g de parte comestível.\n"
    " * Dados em CSV: github.com/raulfdm/taco-api (MIT). */\n"
)
body = "window.TACO = " + json.dumps(
    {
        "fields": [k for k, _ in FIELDS],
        "cats": ["", "Cereais", "Verduras e hortaliças", "Frutas", "Gorduras e óleos", "Peixes e frutos do mar",
                 "Carnes", "Leite e derivados", "Bebidas", "Ovos", "Doces e açucarados", "Miscelâneas",
                 "Industrializados", "Preparados", "Leguminosas", "Nozes e sementes"],
        "foods": rows,
    },
    ensure_ascii=False,
    separators=(",", ":"),
) + ";\n"
out.write_text(header + body.replace("],[", "],\n["), encoding="utf-8")
print(f"{len(rows)} alimentos -> {out} ({out.stat().st_size // 1024} KB)")
