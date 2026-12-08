"""Landmark checks on the committed images: is each map the right way round?

The app expects texture centre = longitude 0 (east positive), and many USGS
and PDS products put 180 there instead (`center_lon: 180` in the manifest).
A map half a turn out still looks like a planet, so these tests look up known
features by longitude and latitude. Before #40, five maps failed them.

    docker compose run --rm --entrypoint python3 textures tools/textures/test_landmarks.py
"""

import os
import unittest

import numpy as np
from PIL import Image

IMAGES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "assets", "static", "images")


def load(name, mode="L"):
    return np.asarray(Image.open(os.path.join(IMAGES, name)).convert(mode), float)


def box(a, lon0, lon1, lat0, lat1):
    """Mean of an equirectangular image over a lon/lat box (degrees, east
    positive, -180..180, wrapping)."""
    h, w = a.shape[:2]
    xs = [int((lon + 180) / 360 * w) % w for lon in np.arange(lon0, lon1, 360 / w)]
    y0, y1 = int((90 - lat1) / 180 * h), int((90 - lat0) / 180 * h)
    return a[y0:y1][:, xs].mean(axis=(0, 1))


class ColourMaps(unittest.TestCase):
    def test_pluto_heart_is_at_175e(self):
        # Sputnik Planitia (bright nitrogen ice) vs Cthulhu Macula (dark).
        a = load("pluto_1k_grayscale.jpg")
        self.assertGreater(box(a, 165, 190, 5, 35), box(a, 100, 150, -15, 5) + 100)

    def test_callisto_valhalla_is_at_56w(self):
        a = load("callisto_1800x900_color.jpg")
        self.assertGreater(box(a, -61, -51, 10, 20), box(a, -180, 180, -60, 60) + 10)

    def test_titan_xanadu_is_at_100w(self):
        # Xanadu (bright) vs the Belet dune sea (dark), ~105E.
        a = load("titan_1k_grayscale.jpg")
        self.assertGreater(box(a, -120, -80, -20, 0), box(a, 90, 120, -15, 0) + 60)

    def test_europa_trailing_hemisphere_is_darker(self):
        # Sulfur from Io darkens the trailing side, centred on 90E (270W).
        a = load("europa_2k_color.jpg")
        self.assertLess(box(a, 45, 135, -40, 40), box(a, -135, -45, -40, 40) - 20)

    def test_ganymede_galileo_regio_is_at_145w(self):
        a = load("ganymede_1024x512_color.jpg")
        self.assertLess(box(a, -165, -125, 20, 50), box(a, -180, 180, -60, 60) - 15)


class NormalMaps(unittest.TestCase):
    """Red is east, green north (0.5 = flat): a volcano's flanks lean out."""

    def tilt(self, name, lon0, lon1, lat0, lat1):
        n = load(name, "RGB") / 255 * 2 - 1
        return box(n, lon0, lon1, lat0, lat1)

    def test_olympus_mons_flanks_lean_away_from_134w(self):
        west = self.tilt("mars_2k_normal.png", -140, -137, 17, 20)
        east = self.tilt("mars_2k_normal.png", -131, -128, 17, 20)
        self.assertLess(west[0], -0.05)
        self.assertGreater(east[0], 0.05)

    def test_olympus_mons_north_flank_leans_north(self):
        north = self.tilt("mars_2k_normal.png", -136, -132, 21, 24)
        south = self.tilt("mars_2k_normal.png", -136, -132, 13, 16)
        self.assertGreater(north[1], 0.05)
        self.assertLess(south[1], -0.05)

    def test_herschel_on_mimas_is_at_112w(self):
        # A 130 km crater: its inner walls lean in, toward 112W.
        west = self.tilt("mimas_2k_normal.png", -130, -126, -4, 1)
        east = self.tilt("mimas_2k_normal.png", -102, -98, -4, 1)
        self.assertGreater(west[0], 0.15)
        self.assertLess(east[0], -0.15)

    def test_maxwell_montes_on_venus_is_at_3e_65n(self):
        # Venus' highest mountains: the relief there dwarfs the lowland plains.
        n = load("venus_2k_normal.png", "RGB") / 255 * 2 - 1
        rough = np.hypot(n[..., 0], n[..., 1])
        self.assertGreater(box(rough, -2, 10, 60, 70), 3 * box(rough, -60, -20, -10, 10))


if __name__ == "__main__":
    unittest.main(verbosity=2)
