"""Unit tests for the texture tool's map maths (no network).

    docker compose run --rm --entrypoint python3 textures tools/textures/test_fetch.py
"""

import os
import sys
import unittest

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch  # noqa: E402

R = 100_000.0  # a 100 km body: texels ~5 km, so a 5 km bump has real slopes


def bump(h=64, w=128, row=32, col=64, height=5000.0, sigma=4.0):
    y, x = np.mgrid[0:h, 0:w]
    return height * np.exp(-((y - row) ** 2 + (x - col) ** 2) / (2 * sigma ** 2))


def decode(rgb):
    return rgb.astype(float) / 255 * 2 - 1


class NormalsFromHeights(unittest.TestCase):
    def setUp(self):
        self.n = decode(fetch.normals_from_heights(bump(), np.ones((64, 128), bool), R, strength=1.0))

    def test_flat_ground_points_up(self):
        np.testing.assert_allclose(self.n[5, 5], [0, 0, 1], atol=0.01)

    def test_east_flank_tilts_east(self):
        # East of the peak the ground falls away eastward: the normal leans
        # east (red up), not north.
        nx, ny, _ = self.n[32, 69]
        self.assertGreater(nx, 0.05)
        self.assertAlmostEqual(ny, 0, delta=0.01)

    def test_west_flank_tilts_west(self):
        self.assertLess(self.n[32, 59][0], -0.05)

    def test_north_flank_tilts_north(self):
        # North of the peak is a smaller row index (rows run north to south);
        # green is north in three.js' (OpenGL) convention.
        nx, ny, _ = self.n[27, 64]
        self.assertGreater(ny, 0.05)
        self.assertAlmostEqual(nx, 0, delta=0.01)

    def test_strength_scales_the_tilt(self):
        n3 = decode(fetch.normals_from_heights(bump(), np.ones((64, 128), bool), R, strength=3.0))
        self.assertGreater(n3[32, 69][0], self.n[32, 69][0])

    def test_east_slopes_steepen_toward_the_poles(self):
        # The same height step spans less ground at high latitude.
        ramp = np.tile(np.arange(128, dtype=float) * 50, (64, 1))
        n = decode(fetch.normals_from_heights(ramp, np.ones((64, 128), bool), R))
        self.assertGreater(abs(n[4, 64][0]), abs(n[32, 64][0]))

    def test_polar_rows_difference_over_comparable_ground(self):
        # Texel-scale noise near a pole would be amplified by 1/cos(lat) if
        # neighbours were differenced; spanning ~1/cos(lat) texels keeps the
        # tilt comparable to the same noise at the equator.
        rng = np.random.default_rng(1)
        noise = rng.normal(0, 500, (64, 128))
        n = decode(fetch.normals_from_heights(noise, np.ones((64, 128), bool), R))
        tilt = np.degrees(np.arccos(n[..., 2]))
        self.assertLess(tilt[1].mean(), 3 * tilt[32].mean())

    def test_no_data_is_flat_not_a_cliff(self):
        heights = np.full((64, 128), 3000.0)
        valid = np.ones((64, 128), bool)
        heights[40:] = -32768.0
        valid[40:] = False
        n = decode(fetch.normals_from_heights(heights, valid, R))
        np.testing.assert_allclose(n[39:42, 10], [[0, 0, 1]] * 3, atol=0.01)

    def test_longitude_wraps(self):
        # A bump straddling the map's left edge (lon 180W) tilts the texels
        # just inside the right edge (lon 180E) too.
        edge = np.roll(bump(), 64, axis=1)
        n = decode(fetch.normals_from_heights(edge, np.ones((64, 128), bool), R))
        self.assertLess(n[32, 125][0], -0.01)


class EllipsoidFit(unittest.TestCase):
    def test_a_pure_ellipsoid_leaves_no_terrain(self):
        h, w = 90, 180
        lat = (0.5 - (np.arange(h) + 0.5) / h) * np.pi
        lon = ((np.arange(w) + 0.5) / w) * 2 * np.pi
        lon, lat = np.meshgrid(lon, lat)
        a, b, c = 207.8e3, 196.7e3, 190.6e3  # Mimas
        r = 1 / np.sqrt((np.cos(lat) * np.cos(lon) / a) ** 2 + (np.cos(lat) * np.sin(lon) / b) ** 2 + (np.sin(lat) / c) ** 2)
        crater = bump(h, w, 45, 90, -3000.0, 3.0)
        valid = np.ones((h, w), bool)
        resid = r + crater - fetch.ellipsoid_fit(r + crater, valid)
        self.assertLess(np.abs(resid - crater).max(), 150)  # the bulge (17 km) is gone
        self.assertLess(resid[45, 90], -2500)               # the crater stays


class ReadRawDem(unittest.TestCase):
    def test_averages_the_whole_raster_at_any_size(self):
        # A 3:2 size ratio, not an integer factor: every source row and
        # column must still land in the output (the east half is high).
        import tempfile
        full = np.zeros((30, 60), ">i2")
        full[:, 30:] = 1000
        with tempfile.NamedTemporaryFile(suffix=".img") as f:
            full.tofile(f.name)
            heights, valid = fetch.read_dem(f.name, 40, {"width": 60, "height": 30, "dtype": ">i2"})
        self.assertEqual(heights.shape, (20, 40))
        self.assertTrue(valid.all())
        self.assertAlmostEqual(heights[:, :20].mean(), 0, delta=1)
        self.assertAlmostEqual(heights[:, 20:].mean(), 1000, delta=1)


class MosaicDem(unittest.TestCase):
    """An equatorial band (±30°, value 1) over a north polar stereographic cap
    (to 20°N, value 2), on a 100 km sphere, 2° pixels."""

    R = 100000.0

    def tile(self, path, proj, bounds, size, value):
        from osgeo import gdal, osr
        x0, y0, x1, y1 = bounds
        ds = gdal.GetDriverByName("GTiff").Create(path, size[0], size[1], 1, gdal.GDT_Float32)
        ds.SetGeoTransform((x0, (x1 - x0) / size[0], 0, y1, 0, -(y1 - y0) / size[1]))
        srs = osr.SpatialReference()
        srs.ImportFromProj4(proj)
        ds.SetProjection(srs.ExportToWkt())
        band = ds.GetRasterBand(1)
        band.SetNoDataValue(-3.4028227e38)
        band.WriteArray(np.full((size[1], size[0]), value, "float32"))
        ds.FlushCache()

    def test_band_over_caps_on_one_global_grid(self):
        import math
        import tempfile
        from osgeo import gdal
        r = self.R
        with tempfile.TemporaryDirectory() as tmp:
            band, cap, out = (os.path.join(tmp, n) for n in ("band.tif", "cap.tif", "out.tif"))
            self.tile(band, f"+proj=eqc +lon_0=180 +R={r} +units=m +no_defs",
                      (-math.pi * r, -math.pi / 6 * r, math.pi * r, math.pi / 6 * r), (180, 30), 1)
            rho = 2 * r * math.tan(math.radians(35))  # stereographic radius of 20°N
            self.tile(cap, f"+proj=stere +lat_0=90 +lon_0=0 +k=1 +R={r} +units=m +no_defs",
                      (-rho, -rho, rho, rho), (100, 100), 2)
            fetch.mosaic_dem([cap, band], out)
            ds = gdal.Open(out)
            self.assertEqual((ds.RasterXSize, ds.RasterYSize), (180, 90))
            a = ds.GetRasterBand(1).ReadAsArray()
            row = lambda lat: int((90 - lat) / 2)  # noqa: E731
            self.assertTrue((a[row(80)] == 2).all(), "the cap fills the north")
            self.assertTrue((a[row(1)] == 1).all(), "the band fills the equator")
            self.assertTrue((a[row(25)] == 1).all(), "the band wins where they overlap")
            self.assertTrue((a[row(-60)] < -1e30).all(), "no tile: no data")


class RollHalf(unittest.TestCase):
    def test_moves_the_180_centre_to_the_edges(self):
        im = Image.new("L", (8, 2), 0)
        im.putpixel((4, 0), 255)  # map centre of a 180-centred map = lon 180
        out = fetch.roll_half(im)
        self.assertEqual(out.getpixel((0, 0)), 255)  # lon 180 is now the left edge
        self.assertEqual(out.size, (8, 2))


if __name__ == "__main__":
    unittest.main(verbosity=2)
