#!/usr/bin/env python3
"""Line-by-line Python mirror of Starweave/Astronomy/*.swift, checked against astropy.

Run: pip install astropy && python3 tools/verify_astronomy.py
It prints the angular error (degrees) of each body for a few dates and places.
"""
import math
from datetime import datetime, timezone

D2R = math.pi / 180.0


def julian_day(dt):
    return dt.timestamp() / 86400.0 + 2440587.5


def gmst_deg(jd):
    t = (jd - 2451545.0) / 36525.0
    g = 280.46061837 + 360.98564736629 * (jd - 2451545.0) + 0.000387933 * t * t - t ** 3 / 38710000.0
    return g % 360.0


def mat_vec(m, v):
    return [sum(m[i][j] * v[j] for j in range(3)) for i in range(3)]


def precession_matrix(jd):
    t = (jd - 2451545.0) / 36525.0
    zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) / 3600 * D2R
    z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) / 3600 * D2R
    th = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) / 3600 * D2R
    cz, sz, cZ, sZ, ct, st = math.cos(zeta), math.sin(zeta), math.cos(z), math.sin(z), math.cos(th), math.sin(th)
    return [[cz * cZ * ct - sz * sZ, -sz * cZ * ct - cz * sZ, -cZ * st],
            [cz * sZ * ct + sz * cZ, -sz * sZ * ct + cz * cZ, -sZ * st],
            [cz * st, -sz * st, ct]]


def unit(ra, dec):
    return [math.cos(dec * D2R) * math.cos(ra * D2R), math.cos(dec * D2R) * math.sin(ra * D2R), math.sin(dec * D2R)]


def horizon_matrix(lat, lst):
    """Equatorial (of date) -> local frame (x North, y West, z Up)."""
    p, l = lat * D2R, lst * D2R
    rz = [[math.cos(l), math.sin(l), 0], [-math.sin(l), math.cos(l), 0], [0, 0, 1]]
    lm = [[-math.sin(p), 0, math.cos(p)], [0, -1, 0], [math.cos(p), 0, math.sin(p)]]
    return [[sum(lm[i][k] * rz[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def alt_az(v):
    alt = math.degrees(math.asin(max(-1, min(1, v[2]))))
    az = math.degrees(math.atan2(-v[1], v[0])) % 360
    return alt, az


# Keplerian elements, Standish (JPL) "Approximate Positions of the Planets", 1800-2050 AD
EL = {
    "mercury": [0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749, 252.25032350, 149472.67411175, 77.45779628, 0.16047689, 48.33076593, -0.12534081],
    "venus": [0.72333566, 0.00000390, 0.00677672, -0.00004107, 3.39467605, -0.00078890, 181.97909950, 58517.81538729, 131.60246718, 0.00268329, 76.67984255, -0.27769418],
    "earth": [1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668, 100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0.0, 0.0],
    "mars": [1.52371034, 0.00001847, 0.09339410, 0.00007882, 1.84969142, -0.00813131, -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891, -0.29257343],
    "jupiter": [5.20288700, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714, 34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909, 0.20469106],
    "saturn": [9.53667594, -0.00125060, 0.05386179, -0.00050991, 2.48599187, 0.00193609, 49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448, -0.28867794],
    "uranus": [19.18916464, -0.00196176, 0.04725744, -0.00004397, 0.77263783, -0.00242939, 313.23810451, 428.48202785, 170.95427630, 0.40805281, 74.01692503, 0.04240589],
    "neptune": [30.06992276, 0.00026291, 0.00859048, 0.00005105, 1.77004347, 0.00035372, -55.12002969, 218.45945325, 44.96476227, -0.32241464, 131.78422574, -0.00508664],
}
OBL = 23.43928 * D2R


def helio(name, t):
    e0 = EL[name]
    a = e0[0] + e0[1] * t
    e = e0[2] + e0[3] * t
    i = (e0[4] + e0[5] * t) * D2R
    L = e0[6] + e0[7] * t
    wbar = e0[8] + e0[9] * t
    node = e0[10] + e0[11] * t
    w = (wbar - node) * D2R
    M = ((L - wbar + 180) % 360 - 180) * D2R
    E = M + e * math.sin(M)
    for _ in range(8):
        E -= (E - e * math.sin(E) - M) / (1 - e * math.cos(E))
    xp, yp = a * (math.cos(E) - e), a * math.sqrt(1 - e * e) * math.sin(E)
    O = node * D2R
    cw, sw, cO, sO, ci, si = math.cos(w), math.sin(w), math.cos(O), math.sin(O), math.cos(i), math.sin(i)
    x = (cw * cO - sw * sO * ci) * xp + (-sw * cO - cw * sO * ci) * yp
    y = (cw * sO + sw * cO * ci) * xp + (-sw * sO + cw * cO * ci) * yp
    z = (sw * si) * xp + (cw * si) * yp
    return [x, y, z]


def ecl_to_eq(v, eps=OBL):
    return [v[0], math.cos(eps) * v[1] - math.sin(eps) * v[2], math.sin(eps) * v[1] + math.cos(eps) * v[2]]


def norm(v):
    r = math.sqrt(sum(c * c for c in v))
    return [c / r for c in v], r


def planet_j2000(name, jd):
    t = (jd - 2451545.0) / 36525.0
    earth = helio("earth", t)
    if name == "sun":
        g = [-c for c in earth]
    else:
        p = helio(name, t)
        g = [p[k] - earth[k] for k in range(3)]
    return norm(ecl_to_eq(g))


def moon_of_date(jd, lat, lst):
    """Astronomical Almanac low-precision Moon, then topocentric. Returns unit vector (equator of date)."""
    t = (jd - 2451545.0) / 36525.0
    s = lambda a: math.sin(a * D2R)
    c = lambda a: math.cos(a * D2R)
    lam = 218.32 + 481267.881 * t + 6.29 * s(135.0 + 477198.87 * t) - 1.27 * s(259.3 - 413335.36 * t) \
        + 0.66 * s(235.7 + 890534.22 * t) + 0.21 * s(269.9 + 954397.74 * t) \
        - 0.19 * s(357.5 + 35999.05 * t) - 0.11 * s(186.5 + 966404.03 * t)
    bet = 5.13 * s(93.3 + 483202.02 * t) + 0.28 * s(228.2 + 960400.89 * t) \
        - 0.28 * s(318.3 + 6003.15 * t) - 0.17 * s(217.6 - 407332.21 * t)
    par = 0.9508 + 0.0518 * c(135.0 + 477198.87 * t) + 0.0095 * c(259.3 - 413335.36 * t) \
        + 0.0078 * c(235.7 + 890534.22 * t) + 0.0028 * c(269.9 + 954397.74 * t)
    r = 1.0 / math.sin(par * D2R)  # Earth radii
    ecl = [r * c(bet) * c(lam), r * c(bet) * s(lam), r * s(bet)]
    eps = (23.439291 - 0.0130042 * t) * D2R
    eq = ecl_to_eq(ecl, eps)
    obs = [c(lat) * c(lst), c(lat) * s(lst), s(lat)]
    return norm([eq[k] - obs[k] for k in range(3)])


def local(v_eq_date, lat, lst):
    return alt_az(mat_vec(horizon_matrix(lat, lst), v_eq_date))


def main():
    from astropy.time import Time
    from astropy.coordinates import EarthLocation, AltAz, SkyCoord, get_body, solar_system_ephemeris
    import astropy.units as u
    import warnings
    warnings.filterwarnings("ignore")
    cases = [(datetime(2026, 12, 14, 12, 0, tzinfo=timezone.utc), 37.5665, 126.9780),
             (datetime(2027, 6, 1, 3, 30, tzinfo=timezone.utc), -33.87, 151.21),
             (datetime(2030, 3, 20, 20, 0, tzinfo=timezone.utc), 51.48, -0.0)]
    stars = {"Sirius": (101.2872, -16.7161), "Polaris": (37.9546, 89.2641), "Vega": (279.2347, 38.7837)}

    def sep(a1, z1, a2, z2):
        v1 = [math.cos(a1 * D2R) * math.cos(z1 * D2R), math.cos(a1 * D2R) * math.sin(z1 * D2R), math.sin(a1 * D2R)]
        v2 = [math.cos(a2 * D2R) * math.cos(z2 * D2R), math.cos(a2 * D2R) * math.sin(z2 * D2R), math.sin(a2 * D2R)]
        return math.degrees(math.acos(max(-1, min(1, sum(p * q for p, q in zip(v1, v2))))))

    worst = 0.0
    with solar_system_ephemeris.set("builtin"):
        for dt, lat, lon in cases:
            jd = julian_day(dt)
            lst = (gmst_deg(jd) + lon) % 360
            P = precession_matrix(jd)
            t = Time(dt)
            loc = EarthLocation(lat=lat * u.deg, lon=lon * u.deg, height=0 * u.m)
            frame = AltAz(obstime=t, location=loc, pressure=0)
            print(f"\n{dt.isoformat()}  lat {lat} lon {lon}")
            for name, (ra, dec) in stars.items():
                a, z = local(mat_vec(P, unit(ra, dec)), lat, lst)
                ref = SkyCoord(ra=ra * u.deg, dec=dec * u.deg, frame="icrs").transform_to(frame)
                err = sep(a, z, ref.alt.deg, ref.az.deg)
                worst = max(worst, err)
                print(f"  {name:8s} alt {a:7.2f} az {z:7.2f}  err {err:.3f}°")
            for name in ["sun", "mercury", "venus", "mars", "jupiter", "saturn", "uranus", "neptune"]:
                v, _ = planet_j2000(name, jd)
                a, z = local(mat_vec(P, v), lat, lst)
                ref = get_body(name, t, loc).transform_to(frame)
                err = sep(a, z, ref.alt.deg, ref.az.deg)
                worst = max(worst, err)
                print(f"  {name:8s} alt {a:7.2f} az {z:7.2f}  err {err:.3f}°")
            v, _ = moon_of_date(jd, lat, lst)
            a, z = local(v, lat, lst)
            ref = get_body("moon", t, loc).transform_to(frame)
            err = sep(a, z, ref.alt.deg, ref.az.deg)
            worst = max(worst, err)
            print(f"  {'moon':8s} alt {a:7.2f} az {z:7.2f}  err {err:.3f}°")
    print(f"\nworst error: {worst:.3f}°")


if __name__ == "__main__":
    main()
