#!/usr/bin/env python3
"""Build the compact sky catalogs bundled with Starweave.

Input (ThirdPartyData/, from d3-celestial by Olaf Frohn, BSD-3-Clause):
  stars.6.json               Hipparcos stars to V mag 6 (ESA Hipparcos catalogue, 1997)
  starnames.json             designations and proper names keyed by HIP number
  constellations.json        IAU constellation names (incl. Korean) and label positions
  constellations.lines.json  constellation stick figures as RA/Dec polylines
  messier.json               Messier objects (position, type, magnitude, size)

Output (Starweave/Resources/):
  stars.json           [{"h":HIP,"r":RA deg,"d":Dec deg,"m":Vmag,"b":B-V,"n":name,"k":Korean name,"a":Korean aliases,"g":designation,"c":con}]
  constellations.json  [{"id":"And","n":"Andromeda","k":"안드로메다자리","r":..,"d":..,"l":[[[ra,dec],...],...]}]

Usage: python3 tools/build_catalog.py
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "ThirdPartyData"
DST = ROOT / "Starweave" / "Resources"


# Common Korean names of well-known Messier objects (descriptive names, not catalogue data).
# Common Korean names that the name list lacks. KO_PRIMARY replaces the shown name (the list's name becomes an
# alias); KO_ALIAS only adds search words.
KO_PRIMARY = {11767: "북극성"}  # Polaris
KO_ALIAS = {
    91262: "직녀성 직녀별",       # Vega
    97649: "견우성 견우별",       # Altair
    30438: "노인성 남극노인성",   # Canopus
    32349: "천랑성",              # Sirius
}

MESSIER_KO = {
    "M1": "게 성운", "M8": "석호 성운", "M11": "들오리 성단", "M13": "헤라클레스자리 구상성단", "M16": "독수리 성운",
    "M17": "오메가 성운", "M20": "삼렬 성운", "M27": "아령 성운", "M31": "안드로메다은하", "M33": "삼각형자리 은하",
    "M42": "오리온 대성운", "M44": "벌집 성단", "M45": "플레이아데스 성단", "M51": "소용돌이 은하", "M57": "고리 성운",
    "M64": "검은 눈 은하", "M81": "보데 은하", "M82": "시가 은하", "M97": "올빼미 성운", "M101": "바람개비 은하",
    "M104": "솜브레로 은하", "M7": "프톨레마이오스 성단", "M6": "나비 성단", "M22": "궁수자리 구상성단",
}


def clean(s):
    return (s or "").replace("‎", "").replace(" ", " ").strip()


def ra360(x):
    return round(x % 360.0, 4)


def main():
    stars = json.loads((SRC / "stars.6.json").read_text())["features"]
    names = json.loads((SRC / "starnames.json").read_text())
    out = []
    for f in stars:
        hip = int(f["id"])
        ra, dec = f["geometry"]["coordinates"]
        p = f["properties"]
        rec = {"h": hip, "r": ra360(ra), "d": round(dec, 4), "m": round(float(p["mag"]), 2)}
        try:
            rec["b"] = round(float(p.get("bv") or 0.6), 2)
        except ValueError:
            rec["b"] = 0.6
        nm = names.get(str(hip))
        if nm:
            con = clean(nm.get("c"))
            if con:
                rec["c"] = con
            if clean(nm.get("name")):
                rec["n"] = clean(nm["name"])
            if clean(nm.get("ko")):
                rec["k"] = clean(nm["ko"])
        if hip in KO_PRIMARY:
            if rec.get("k"):
                rec["a"] = rec["k"]
            rec["k"] = KO_PRIMARY[hip]
        if hip in KO_ALIAS:
            rec["a"] = (rec.get("a", "") + " " + KO_ALIAS[hip]).strip()
        if nm:
            desig = clean(nm.get("bayer")) or clean(nm.get("flam"))
            if desig and con:
                rec["g"] = f"{desig} {con}"
        out.append(rec)
    out.sort(key=lambda r: r["m"])
    (DST / "stars.json").write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))

    cons = json.loads((SRC / "constellations.json").read_text())["features"]
    lines = {f["id"]: f["geometry"]["coordinates"]
             for f in json.loads((SRC / "constellations.lines.json").read_text())["features"]}
    cout = []
    for f in cons:
        p = f["properties"]
        ra, dec = f["geometry"]["coordinates"]
        cout.append({
            "id": f["id"],
            "n": p["name"],
            "k": p.get("ko") or p["name"],
            "r": ra360(ra),
            "d": round(dec, 3),
            "l": [[[ra360(a), round(b, 4)] for a, b in seg] for seg in lines.get(f["id"], [])],
        })
    (DST / "constellations.json").write_text(json.dumps(cout, ensure_ascii=False, separators=(",", ":")))
    dso = []
    for f in json.loads((SRC / "messier.json").read_text())["features"]:
        p = f["properties"]
        ra, dec = f["geometry"]["coordinates"]
        try:
            size = float(str(p.get("dim") or "0").split("x")[0])
        except ValueError:
            size = 0
        rec = {"id": f["id"], "r": ra360(ra), "d": round(dec, 4), "m": p.get("mag") or 9, "t": p.get("type") or "",
               "s": size, "e": p.get("alt") or ""}
        if f["id"] in MESSIER_KO:
            rec["k"] = MESSIER_KO[f["id"]]
        dso.append(rec)
    dso.sort(key=lambda r: r["m"])
    (DST / "dsos.json").write_text(json.dumps(dso, ensure_ascii=False, separators=(",", ":")))
    web = ROOT / "docs" / "data"
    if web.is_dir():
        for name in ("stars.json", "constellations.json", "dsos.json"):
            (web / name).write_text((DST / name).read_text())
    print(f"dsos: {len(dso)}")
    print(f"stars: {len(out)} ({sum(1 for r in out if 'n' in r)} named), constellations: {len(cout)}")


if __name__ == "__main__":
    main()
