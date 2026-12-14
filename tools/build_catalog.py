#!/usr/bin/env python3
"""Build the compact sky catalogs bundled with Starweave.

Input (ThirdPartyData/, from d3-celestial by Olaf Frohn, BSD-3-Clause):
  stars.6.json               Hipparcos stars to V mag 6 (ESA Hipparcos catalogue, 1997)
  starnames.json             designations and proper names keyed by HIP number
  constellations.json        IAU constellation names (incl. Korean) and label positions
  constellations.lines.json  constellation stick figures as RA/Dec polylines

Output (Starweave/Resources/):
  stars.json           [{"h":HIP,"r":RA deg,"d":Dec deg,"m":Vmag,"b":B-V,"n":name,"k":Korean name,"g":designation,"c":con}]
  constellations.json  [{"id":"And","n":"Andromeda","k":"안드로메다자리","r":..,"d":..,"l":[[[ra,dec],...],...]}]

Usage: python3 tools/build_catalog.py
"""
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "ThirdPartyData"
DST = ROOT / "Starweave" / "Resources"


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
    print(f"stars: {len(out)} ({sum(1 for r in out if 'n' in r)} named), constellations: {len(cout)}")


if __name__ == "__main__":
    main()
